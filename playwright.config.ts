import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./tests/e2e/server.ts";

// End-to-end tests run the built server and web app together. tests/e2e/global-setup.ts creates the
// database, loads the synthetic nights, and starts the server.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  forbidOnly: process.env["CI"] !== undefined,
  // The tests share one database, and some of them write notes. One worker runs one test at a
  // time, so each test reads only its own notes.
  workers: 1,
  reporter: process.env["CI"] === undefined ? "list" : [["list"], ["github"]],
  use: {
    baseURL: BASE_URL,
    // The browser runs in Asia/Tokyo, and the server's home zone is America/Chicago. A page that
    // formats a time in the device's zone shows a different hour, and its test fails.
    timezoneId: "Asia/Tokyo",
    // The app formats dates, times, and numbers for the browser's locale. The tests expect US
    // English text, so the browser uses `en-US` on every machine.
    locale: "en-US",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
