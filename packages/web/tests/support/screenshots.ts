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
 * Waits for the CSS transitions that a color scheme change starts. shadcn's controls fade between
 * colors, and a screenshot taken during the fade shows a color from neither scheme.
 */
async function waitForTransitions(): Promise<void> {
  // A transition starts when the browser next computes styles, which is by the next frame.
  await new Promise(requestAnimationFrame);
  await Promise.all(
    document
      .getAnimations()
      .filter((animation) => animation instanceof CSSTransition)
      // A transition that's canceled rejects `finished`, and a canceled transition has ended.
      .map(async (animation) => await animation.finished.catch(() => undefined)),
  );
}

/**
 * Saves `name`-<viewport>-<scheme>.png for desktop and phone, in light and dark, to
 * packages/web/tests/__screenshots__/. CI uploads the files as the PR's screenshots.
 */
export async function takeScreenshots(name: string): Promise<void> {
  for (const { label, width, height } of VIEWPORTS) {
    await page.viewport(width, height);
    // Waits for a chart that has just come into view to start. Once it has started, a chart
    // redraws at the new width one frame after its container resizes.
    await new Promise((resolve) => setTimeout(resolve, CHART_START_MS));
    await expect.poll(chartsFillContainers).toBe(true);

    for (const scheme of SCHEMES) {
      await commands.setColorScheme(scheme);
      await waitForTransitions();
      await page.screenshot({ path: `${FOLDER}/${name}-${label}-${scheme}.png` });
    }
  }
}
