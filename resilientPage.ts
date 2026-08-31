import { Page } from "@playwright/test";
import { elementLocators } from "./locatorRegistry";
import {
  applyHealedLocator,
  requestAiSuggestions,
  recordHealingEvent,
  lookupCachedFix,
  storeCachedFix,
  loadHealingCache,
} from "./healingEngine";

// NOTE: Call loadHealingCache() once before your suite runs (e.g. in a
// beforeAll hook) so previously-found fixes don't trigger a fresh AI call.

/**
 * ResilientPage wraps a Playwright Page and adds self-healing actions.
 * If a selector fails, it tries a cached fix first, then falls back to
 * asking OpenAI for a replacement — updating the registry and logging
 * the event when something works.
 */
export class ResilientPage {
  constructor(public page: Page) {}

  /** Click an element, healing the selector automatically if it's broken. */
  async smartClick(selector: string, options?: { purpose?: string }) {
    await this.attemptWithHealing("click", selector, undefined, options);
  }

  /** Fill an input, healing the selector automatically if it's broken. */
  async smartFill(selector: string, value: string, options?: { purpose?: string }) {
    await this.attemptWithHealing("fill", selector, value, options);
  }

  /**
   * Runs the requested action, and if it fails with a "not found"-style
   * error, tries to heal the selector (cache first, then AI) and retries.
   */
  private async attemptWithHealing(
    action: "click" | "fill",
    selector: string,
    value?: string,
    options?: { purpose?: string }
  ) {
    try {
      if (action === "click") {
        await this.page.locator(selector).click({ timeout: 5000 });
      } else if (action === "fill" && value !== undefined) {
        await this.page.fill(selector, value);
      }
    } catch (err: any) {
      const errorMsg = err.message || "";
      const healingPattern =
        action === "click"
          ? /(not found|No node found|Unable to find|waiting for locator)/i
          : /(not found|No node found|Unable to find|waiting for selector)/i;

      if (!errorMsg.match(healingPattern)) {
        throw err;
      }

      console.warn(
        `[heal] ${action} failed for: ${selector}. Attempting to heal...`
      );

      // 1. Try a previously-found fix first
      const cachedFix = lookupCachedFix(selector);
      if (cachedFix) {
        console.log(`[heal] Using cached fix for '${selector}'.`);
        try {
          await this.runAction(action, cachedFix.selector, value);
          this.finalizeHeal(selector, cachedFix, action, options);
          return;
        } catch (retryErr) {
          console.error(`[heal] Cached fix no longer works:`, retryErr);
          // fall through to AI
        }
      }

      // 2. Ask the AI for candidate selectors
      console.log(`[heal] No cached fix for '${selector}', asking AI...`);
      const html = await this.page.content();
      const suggestions = await requestAiSuggestions(selector, html, {
        action,
        purpose: options?.purpose,
      });

      for (let i = 0; i < suggestions.length; i++) {
        const candidate = suggestions[i];
        try {
          await this.runAction(action, candidate.selector, value);
          storeCachedFix(selector, candidate);
          this.finalizeHeal(selector, candidate, action, options);
          console.log(
            `[heal] Fixed via AI suggestion ${i + 1}/${suggestions.length}: '${candidate.selector}'`
          );
          return;
        } catch (tryErr) {
          console.warn(
            `[heal] Suggestion ${i + 1}/${suggestions.length} '${candidate.selector}' failed:`,
            tryErr
          );
        }
      }

      console.error(
        `[heal] Could not find a working selector after trying ${suggestions.length} AI suggestions.`
      );
      throw err;
    }
  }

  /** Runs a click or fill against a given selector. */
  private async runAction(action: "click" | "fill", selector: string, value?: string) {
    if (action === "click") {
      await this.page.click(selector);
    } else if (action === "fill" && value !== undefined) {
      await this.page.fill(selector, value);
    }
  }

  /** Updates the registry entry (if one matches) and logs the healing event. */
  private finalizeHeal(
    originalSelector: string,
    fix: { selector: string; confidence: number },
    action: "click" | "fill",
    options?: { purpose?: string }
  ) {
    const logicalName = Object.keys(elementLocators).find(
      (key) => elementLocators[key].selector === originalSelector
    );

    if (logicalName) {
      applyHealedLocator(logicalName, fix.selector, fix.confidence);
    }

    recordHealingEvent({
      logicalName: logicalName ?? "unknown",
      oldSelector: originalSelector,
      newSelector: fix.selector,
      confidence: fix.confidence,
      healedAt: new Date().toISOString(),
      action,
      purpose: options?.purpose,
    });
  }
}
