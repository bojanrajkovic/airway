import { expect, test as base } from "@playwright/test";

// This script runs in each page before the page's own scripts. It's a string because this file
// compiles without the DOM types.
const REPORT_VIOLATIONS = `document.addEventListener("securitypolicyviolation", (event) => {
  void reportCspViolation(event.violatedDirective + ": " + event.blockedURI);
});`;

/**
 * Extends Playwright's `test` so that a test fails when its page violates the
 * Content-Security-Policy. Every spec imports `test` from this file.
 */
export const test = base.extend<{ cspViolations: undefined }>({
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
