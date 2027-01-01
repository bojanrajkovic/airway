import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { configDefaults, defineConfig } from "vitest/config";
import type { BrowserCommand, BrowserConfigOptions } from "vitest/node";
import { decorators } from "./packages/server/rolldown.config.ts";
import { reactPlugins } from "./packages/web/vite.config.ts";

const UNIT = ["tests/**/*.test.ts", "packages/*/tests/**/*.test.{ts,tsx}"];
// Telemetry tests start an OpenTelemetry SDK, which registers process-wide providers.
const TELEMETRY = ["{tests,packages/*/tests}/**/*.telemetry.test.{ts,tsx}"];
// Database tests need Postgres, which `pnpm db:up` starts locally and CI runs as a service.
const DB = ["{tests,packages/*/tests}/**/*.db.test.{ts,tsx}"];
// Browser tests render components in Chromium, which Playwright installs locally and CI's
// Playwright image ships.
const BROWSER = ["{tests,packages/*/tests}/**/*.browser.test.{ts,tsx}"];
// Image tests start the built image named by AIRWAY_IMAGE, through Docker or Podman.
const IMAGE = ["tests/**/*.image.test.ts"];
// Real-data tests rebuild derived from the CPAP data folder named in .env, so only `pnpm check:real` runs them.
const REAL = ["packages/*/tests/**/*.real.test.ts"];

// base.css ends transitions at once under reduced motion, so each screenshot shows the colors of
// its scheme.
const setColorScheme: BrowserCommand<["light" | "dark"]> = async ({ page }, scheme) => {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
};

const resetMedia: BrowserCommand = async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
};

// Browser tests and stories render in the same headless Chromium. Vitest mutates the browser config
// that it receives, so `browser()` returns a new object for each project. The browser runs in
// Asia/Tokyo, and tests set other home zones, so a test fails if code formats a time in the
// browser's zone. The web app formats dates, times, and numbers for the browser's locale. The tests
// expect US English text, so the browser uses `en-US` on every machine.
const browser = (): BrowserConfigOptions => ({
  enabled: true,
  headless: true,
  provider: playwright({ contextOptions: { timezoneId: "Asia/Tokyo", locale: "en-US" } }),
  instances: [{ browser: "chromium" }],
  commands: { setColorScheme, resetMedia },
});

export default defineConfig({
  // Vite can't compile standard decorators, so the `decorators` plugin from the server build
  // compiles them with Babel.
  plugins: [decorators],
  test: {
    // Files and the tests in them run in a random order, so a test that relies on another having
    // run first fails. A failing run prints its seed; `--sequence.seed=<seed>` replays that order.
    sequence: { shuffle: true },
    projects: [
      // Unit tests share one module registry, which is faster than starting a registry for each
      // file. A test that sets process-wide state, such as an OpenTelemetry SDK, needs a project
      // with isolation on.
      {
        extends: true,
        test: {
          name: "unit",
          include: UNIT,
          exclude: [...configDefaults.exclude, ...TELEMETRY, ...DB, ...BROWSER, ...IMAGE, ...REAL],
          isolate: false,
          setupFiles: ["packages/web/tests/support/locale.setup.ts"],
        },
      },
      // Each telemetry file runs isolated, so its SDK records only that file's spans.
      { extends: true, test: { name: "telemetry", include: TELEMETRY } },
      { extends: true, test: { name: "db", include: DB } },
      { extends: true, test: { name: "image", include: IMAGE } },
      { extends: true, test: { name: "real", include: REAL } },
      {
        extends: true,
        plugins: [react(), tailwindcss()],
        resolve: { tsconfigPaths: true },
        // Rebuilds Vite's dependency cache on each run. A stale cache can lack a dependency that
        // source code now imports. Vite then adds it mid-run and reloads the page.
        optimizeDeps: { force: true },
        // Vite resolves the React plugin's dependencies from the project's root, and only
        // packages/web installs React.
        root: "packages/web",
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.{ts,tsx}"],
          browser: browser(),
          setupFiles: ["tests/support/fonts.setup.ts", "tests/support/media.setup.ts"],
        },
      },
      // Renders each story in packages/web/stories/ as a test and saves its screenshots.
      {
        extends: true,
        plugins: [...reactPlugins(), storybookTest({ configDir: "packages/web/.storybook" })],
        resolve: { tsconfigPaths: true },
        // Rebuilds Vite's dependency cache on each run by scanning every story first. If Vite found
        // a new dependency mid-run, it would reload the page and fail the running stories.
        optimizeDeps: {
          entries: ["stories/**/*.stories.tsx", ".storybook/preview.tsx"],
          force: true,
        },
        test: {
          name: "storybook",
          // takeScreenshots writes files, and the Storybook plugin turns off file writes unless the
          // config allows them. Allowing them is safe because the Vitest server listens only on
          // localhost.
          api: { allowWrite: true },
          browser: browser(),
          setupFiles: ["tests/support/fonts.setup.ts", "stories/support/screenshots.setup.ts"],
        },
      },
    ],
  },
});
