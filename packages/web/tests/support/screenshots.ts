import { expect } from "vitest";
import { commands, page, server } from "vitest/browser";

// The absolute path of tests/__screenshots__/, so tests and stories in any folder save to the
// folder that CI uploads. Vite serves this module at its path relative to the project root.
const FOLDER = `${server.config.root}${new URL("../__screenshots__", import.meta.url).pathname}`;

const VIEWPORTS = [
  { label: "desktop", width: 1280, height: 800 },
  { label: "phone", width: 390, height: 844 },
] as const;
const SCHEMES = ["light", "dark"] as const;
const CHART_START_MS = 100;

type ColorScheme = (typeof SCHEMES)[number];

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

// ECharts puts each canvas in a wrapper inside the chart's container, and sizes both to the
// container's width when it redraws.
const chartsFillContainers = (): boolean =>
  [...document.querySelectorAll("canvas")].every(
    (canvas) => canvas.clientWidth === canvas.parentElement?.parentElement?.clientWidth,
  );

/**
 * Saves `name`-<viewport>-<scheme>.png for desktop and phone, in light and dark, to
 * packages/web/tests/__screenshots__/. CI uploads the files as the PR's screenshots.
 */
export async function takeScreenshots(name: string): Promise<void> {
  for (const { label, width, height } of VIEWPORTS) {
    await page.viewport(width, height);
    // A screenshot shows only the viewport, and a chart below the viewport doesn't start, so this
    // call makes the viewport as tall as the page is at this width.
    await page.viewport(width, Math.max(height, document.documentElement.scrollHeight));
    // Waits for a chart that has just come into view to start. Once it has started, a chart
    // redraws at the new width one frame after its container resizes.
    await new Promise((resolve) => setTimeout(resolve, CHART_START_MS));
    await expect.poll(chartsFillContainers).toBe(true);

    for (const scheme of SCHEMES) {
      await commands.setColorScheme(scheme);
      await page.screenshot({ path: `${FOLDER}/${name}-${label}-${scheme}.png` });
    }
  }
}
