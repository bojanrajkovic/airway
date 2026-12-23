import { truncateNotes } from "@airway/testing/database";
import { expect, test as base } from "@playwright/test";
import { DATABASE_URL_VARIABLE } from "./server.ts";

// This script runs in each page before the page's own scripts. It's a string because this file
// compiles without the DOM types.
const REPORT_VIOLATIONS = `document.addEventListener("securitypolicyviolation", (event) => {
  void reportCspViolation(event.violatedDirective + ": " + event.blockedURI);
});`;

/**
 * Extends Playwright's `test` so that it calls `truncateNotes` before each test, and fails a test
 * when its page violates the Content-Security-Policy. Every spec imports `test` from this file.
 */
export const test = base.extend<{ cspViolations: undefined; emptyNotes: undefined }>({
  emptyNotes: [
    async ({}, use) => {
      const url = process.env[DATABASE_URL_VARIABLE];

      if (url === undefined) {
        throw new Error(`Global setup didn't set ${DATABASE_URL_VARIABLE}.`);
      }

      await truncateNotes(url);
      await use(undefined);
    },
    { auto: true },
  ],
  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      await page.exposeFunction("reportCspViolation", (violation: string) => {
        violations.push(violation);
      });
      await page.addInitScript({ content: REPORT_VIOLATIONS });

      await use(undefined);

      expect(violations).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
