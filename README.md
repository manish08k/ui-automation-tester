# Highh UI Tester

A small Playwright proof-of-concept that shows how UI tests can recover from
broken CSS selectors on their own, using OpenAI to suggest a replacement.

## How it works

When a click or fill fails because a selector no longer matches anything on
the page, the suite:

1. Checks a local cache of fixes it has already found for that selector.
2. If nothing is cached, sends the page's HTML to OpenAI and asks for up to
   3 candidate replacement selectors.
3. Tries each candidate until one works, then saves it — both to the
   locator registry (so future runs start with the fixed selector) and to
   a JSON history file (so you can see what changed and why).

## Project layout

- `tests/locatorRegistry.ts` – all selectors used by the tests, in one place
- `tests/healingEngine.ts` – caching, logging, and the OpenAI call that finds replacement selectors
- `tests/resilientPage.ts` – a thin wrapper around Playwright's `Page` with `smartClick` / `smartFill`
- `tests/auth.spec.ts` – example login and add-to-cart tests
- `tests/healing-history.json` – every healing event that's happened so far

## Setup

```bash
npm install
```

Add your OpenAI key to a `.env` file in the project root:

```
OPENAI_API_KEY=your-openai-key
```

## Running the tests

```bash
npm test
```

## Writing a test

```ts
import { test } from "@playwright/test";
import { ResilientPage } from "./resilientPage";
import { elementLocators } from "./locatorRegistry";

test("login", async ({ page }) => {
  const resilientPage = new ResilientPage(page);
  await resilientPage.smartFill(elementLocators.usernameInput.selector, "user");
  await resilientPage.smartFill(elementLocators.passwordInput.selector, "pass");
  await resilientPage.smartClick(elementLocators.loginButton.selector);
});
```

## Adding a locator

Add a new entry to `elementLocators` in `tests/locatorRegistry.ts` — no other
setup needed, `ResilientPage` will heal it the same way as everything else.

## Notes

- Make sure `OPENAI_API_KEY` is set, or the AI-fallback step will fail silently and just re-throw the original error.
- Keep selectors as specific as possible; the more unique a selector is, the better the AI's replacement suggestions tend to be.

## License

ISC
