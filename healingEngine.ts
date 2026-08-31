/**
 * healingEngine.ts
 *
 * The brain of the self-healing mechanism:
 * - Caching and retrieving fixed selectors
 * - Recording healing events to disk
 * - Applying a healed selector to the registry and saving its history
 * - Asking OpenAI to suggest a replacement selector when one breaks
 *
 * File I/O here is synchronous for simplicity — fine for a POC, could be
 * made async if this ever needs to run against a much larger suite.
 */

import { elementLocators, LocatorRecord } from "./locatorRegistry";
import * as fs from "fs";
import * as path from "path";
import OpenAI from "openai";

// In-memory cache of fixes we've already found: brokenSelector -> { selector, confidence }
const fixCache: Record<string, { selector: string; confidence: number }> = {};

const HISTORY_FILE = "healing-history.json";

/**
 * Load previously discovered fixes from healing-history.json into memory.
 * Call this once before your test suite runs so repeat failures don't
 * need a fresh AI call every time.
 */
export function loadHealingCache() {
  const historyPath = path.resolve(__dirname, HISTORY_FILE);
  try {
    if (fs.existsSync(historyPath)) {
      const raw = fs.readFileSync(historyPath, "utf-8");
      const history: any[] = JSON.parse(raw);
      for (const entry of history) {
        if (
          entry.oldSelector &&
          entry.newSelector &&
          entry.confidence !== undefined
        ) {
          fixCache[entry.oldSelector] = {
            selector: entry.newSelector,
            confidence: entry.confidence,
          };
        }
      }
    }
  } catch (e) {
    console.warn("Could not load healing cache:", e);
  }
}

/**
 * Look up a cached fix for a broken selector.
 */
export function lookupCachedFix(
  brokenSelector: string
): { selector: string; confidence: number } | undefined {
  return fixCache[brokenSelector];
}

/**
 * Store a newly discovered fix in the in-memory cache.
 */
export function storeCachedFix(
  brokenSelector: string,
  fix: { selector: string; confidence: number }
) {
  fixCache[brokenSelector] = fix;
}

/**
 * Append a healing event to healing-history.json.
 * Skips writing if the same (oldSelector, newSelector) pair is already recorded.
 */
export function recordHealingEvent(event: {
  logicalName: string;
  oldSelector: string;
  newSelector: string;
  confidence: number;
  healedAt: string;
  action: string;
  purpose?: string;
}) {
  const historyPath = path.resolve(__dirname, HISTORY_FILE);
  let history: any[] = [];
  try {
    if (fs.existsSync(historyPath)) {
      const raw = fs.readFileSync(historyPath, "utf-8");
      history = JSON.parse(raw);
    }
  } catch (e) {
    console.warn(`Could not read ${HISTORY_FILE}:`, e);
  }

  const isDuplicate = history.some(
    (entry) =>
      entry.oldSelector === event.oldSelector &&
      entry.newSelector === event.newSelector
  );
  if (!isDuplicate) {
    history.push(event);
    try {
      fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), "utf-8");
    } catch (e) {
      console.error(`Failed to write ${HISTORY_FILE}:`, e);
    }
  }
}

/**
 * Apply a healed selector to the registry entry, keep the old value in
 * its healing history, and persist the change back to locatorRegistry.ts.
 */
export function applyHealedLocator(
  logicalName: string,
  newSelector: string,
  confidence: number
) {
  const record = elementLocators[logicalName];
  if (!record) {
    throw new Error(`Locator '${logicalName}' not found in locatorRegistry.ts`);
  }

  record.healingHistory = record.healingHistory || [];
  record.healingHistory.push({
    selector: record.selector,
    confidence: record.confidence,
    healedAt: new Date().toISOString(),
  });

  record.selector = newSelector;
  record.confidence = confidence;
  record.lastUpdated = new Date().toISOString();

  saveLocatorRegistry();
}

/**
 * Ask OpenAI for up to 3 replacement selectors for a selector that just
 * failed, given the page's current HTML. Only suggestions with
 * confidence > 0.75 are returned, sorted highest confidence first.
 */
export async function requestAiSuggestions(
  failedSelector: string,
  html: string,
  options?: { action?: string; purpose?: string }
): Promise<Array<{ selector: string; confidence: number }>> {
  const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  const { action, purpose } = options || {};

  let contextNotes = "";
  if (action) {
    contextNotes += `\nAction being performed: ${action}`;
  }
  if (purpose) {
    contextNotes += `\nPurpose of the locator: ${purpose}`;
  }

  const systemPrompt = `You are an expert UI test automation assistant. Your job is to suggest up to 3 CSS selectors for a given element when the original one is broken.
- Only include selectors with confidence > 0.75, and order them by descending confidence. Return only the top 3.
- If the "purpose" includes an item name (e.g., "Add Sauce Labs Bike Light to cart"), selectors that include this name (in data attributes, aria-labels, or text) should be given higher confidence.
- Example: If the purpose is "Add Sauce Labs Bike Light to cart" and there is a selector like button[data-test='add-to-cart-sauce-labs-bike-light'], this should have the highest confidence.
`;

  const userPrompt = `
The original CSS selector failed: \`${failedSelector}\`
${contextNotes}

Here is the HTML of the page:
\`\`\`html
${html}
\`\`\`

Please analyze the HTML and suggest up to 3 **most likely CSS selectors** that match the same element. Return your answer as a JSON array in the following format:

[
  {
    "selector": "your-best-selector-here",
    "confidence": 0.0 to 1.0
  },
  ...
]

- Only include selectors with "confidence" > 0.75.
- Order the array by descending confidence.
- If the purpose includes an item name, selectors that include this name (in data attributes, aria-labels, or text) should have higher confidence.
- Do not include any explanation or text outside the JSON array.

Example:
Purpose: "Add Sauce Labs Bike Light to cart"
HTML contains: <button data-test='add-to-cart-sauce-labs-bike-light'>Add to cart</button>
A correct answer would be:
[
  {
    "selector": "button[data-test='add-to-cart-sauce-labs-bike-light']",
    "confidence": 0.98
  }
]
`;

  try {
    const response = await client.chat.completions.create({
      model: "gpt-3.5-turbo",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.2,
    });
    const reply = response.choices[0].message?.content?.trim() ?? "";
    console.log("AI suggestion raw reply:", reply);

    let parsed: any = undefined;
    const arrayMatch = reply.match(/\[[\s\S]*?\]/);
    const objectMatch = reply.match(/\{[\s\S]*?\}/);

    if (arrayMatch) {
      try {
        let arrStr = arrayMatch[0]
          .replace(/,\s*\]/g, "]")
          .replace(/,\s*\}/g, "}")
          .trim();
        parsed = JSON.parse(arrStr);
      } catch (e) {
        console.warn(
          "Failed to parse JSON array from AI reply (after cleanup):",
          e,
          "\nRaw reply:",
          reply
        );
      }
    }

    if (!parsed && objectMatch) {
      try {
        const single = JSON.parse(objectMatch[0]);
        if (
          typeof single.selector === "string" &&
          typeof single.confidence === "number"
        ) {
          parsed = [single];
        }
      } catch (e) {
        console.warn(
          "Failed to parse JSON object from AI reply:",
          e,
          "\nRaw reply:",
          reply
        );
      }
    }

    if (!parsed) {
      console.warn("No valid JSON found in AI reply. Raw reply:", reply);
      return [];
    }

    if (!Array.isArray(parsed)) {
      console.warn("Parsed AI reply is not an array:", parsed);
      return [];
    }

    const valid = parsed.filter(
      (item) =>
        typeof item.selector === "string" &&
        typeof item.confidence === "number" &&
        item.confidence > 0.75
    );
    valid.sort((a, b) => b.confidence - a.confidence);
    const top3 = valid.slice(0, 3);
    console.log("Usable AI suggestions:", top3);
    return top3;
  } catch (err: any) {
    console.error(
      "OpenAI requestAiSuggestions failed:",
      err,
      "\nRaw reply:",
      (err && err.response && err.response.data) || ""
    );
    return [];
  }
}

/**
 * Write the current in-memory locator registry back to locatorRegistry.ts.
 * Called automatically by applyHealedLocator so healed selectors survive
 * across test runs.
 */
export function saveLocatorRegistry() {
  const filePath = path.resolve(__dirname, "locatorRegistry.ts");
  const header = `export interface LocatorRecord {
  selector: string;
  confidence: number;
  lastUpdated: string; // ISO date
  healingHistory?: Array<{
    selector: string;
    confidence: number;
    healedAt: string;
  }>;
}

export const elementLocators: Record<string, LocatorRecord> = `;
  const body =
    header +
    JSON.stringify(elementLocators, null, 2)
      .replace(/"([^"]+)":/g, "$1:")
      .replace(/"([^"]+)"/g, (_, v) => `"${v.replace(/"/g, '\\"')}"`) +
    ";\n";
  fs.writeFileSync(filePath, body, "utf-8");
}
