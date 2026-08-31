/**
 * locatorRegistry.ts
 *
 * Central registry of element locators used across the test suite.
 * Each entry tracks its current selector plus a history of past
 * selectors it was healed from, so you can see how it drifted over time.
 *
 * To add a new element, just add a new key to `elementLocators` below.
 */

export interface LocatorRecord {
  selector: string;
  confidence: number;
  lastUpdated: string; // ISO date
  healingHistory?: Array<{
    selector: string;
    confidence: number;
    healedAt: string;
  }>;
}

export const elementLocators: Record<string, LocatorRecord> = {
  // Login button on the main page
  loginButton: {
    selector: "[id='loginn-button']",
    confidence: 1.0,
    lastUpdated: new Date().toISOString(),
    healingHistory: [],
  },
  // Username input field on the login page
  usernameInput: {
    selector: "[id='user-name']",
    confidence: 1.0,
    lastUpdated: new Date().toISOString(),
    healingHistory: [],
  },
  // Password input field on the login page
  passwordInput: {
    selector: "[id='password']",
    confidence: 1.0,
    lastUpdated: new Date().toISOString(),
    healingHistory: [],
  },
  // Add more locators as needed
};
