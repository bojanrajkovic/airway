import { commands, page, server } from "vitest/browser";

// The absolute path of tests/__screenshots__/, so tests and stories in any folder save to the
// folder that CI uploads. Vite serves this module at its path relative to the project root.
const FOLDER = `${server.config.root}${new URL("../__screenshots__", import.meta.url).pathname}`;

const VIEWPORTS = [
  { label: "desktop", width: 1280, height: 800 },
  { label: "phone", width: 390, height: 844 },
] as const;
const SCHEMES = ["light", "dark"] as const;
const CHART_RESIZE_MS = 100;

export type ColorScheme = (typeof SCHEMES)[number];

declare module "vitest/browser" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- module augmentation merges into an interface
  interface BrowserCommands {
    /**
     * Emulates the color scheme with Playwright's emulateMedia. vitest.config.ts defines the
     * command.
     */
    setColorScheme: (scheme: ColorScheme) => Promise<void>;
  }
}

/**
 * Saves `name`-<viewport>-<scheme>.png for desktop and phone, in light and dark, to
 * packages/web/tests/__screenshots__/. CI uploads the files as the PR's screenshots.
 */
export async function takeScreenshots(name: string): Promise<void> {
  for (const { label, width, height } of VIEWPORTS) {
    await page.viewport(width, height);
    // A chart redraws at its new width 60 ms after its container resizes, because echarts-for-react
    // waits for resizing to stop.
    await new Promise((resolve) => setTimeout(resolve, CHART_RESIZE_MS));

    for (const scheme of SCHEMES) {
      await commands.setColorScheme(scheme);
      await page.screenshot({ path: `${FOLDER}/${name}-${label}-${scheme}.png` });
    }
  }
}
