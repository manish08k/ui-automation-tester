/**
 * auth.spec.ts
 *
 * Example Playwright tests using the ResilientPage wrapper.
 * Covers login and add-to-cart flows on saucedemo.com.
 */

import { test, expect } from "@playwright/test";
import { elementLocators } from "./locatorRegistry";
import { ResilientPage } from "./resilientPage";
import { loadHealingCache } from "./healingEngine";

// Load any previously-found fixes once before the suite runs
test.beforeAll(() => {
  loadHealingCache();
});

test("TC001 user can log in and land on the inventory page", async ({ page }) => {
  await page.goto("https://www.saucedemo.com/");
  const resilientPage = new ResilientPage(page);

  await resilientPage.smartFill(elementLocators.usernameInput.selector, "standard_user");
  await resilientPage.smartFill(elementLocators.passwordInput.selector, "secret_sauce");
  await resilientPage.smartClick(elementLocators.loginButton.selector, {
    purpose: "Click on login button to do login",
  });

  await expect(page).toHaveURL("https://www.saucedemo.com/inventory.html");
});

test("TC002 user can add a product to the cart from the inventory page", async ({ page }) => {
  await page.goto("https://www.saucedemo.com/");
  const resilientPage = new ResilientPage(page);

  await resilientPage.smartFill(elementLocators.usernameInput.selector, "standard_user");
  await resilientPage.smartFill(elementLocators.passwordInput.selector, "secret_sauce");
  await resilientPage.smartClick(elementLocators.loginButton.selector, {
    purpose: "Click on login button to do login",
  });

  await expect(page).toHaveURL("https://www.saucedemo.com/inventory.html");

  await resilientPage.smartClick("[class='btn_primary1']", {
    purpose: "Add Sauce Labs Fleece Jacket to cart",
  });

  await page.goto("https://www.saucedemo.com/cart.html");
  await expect(page.getByText("CHECKOUT")).toBeVisible();
});
