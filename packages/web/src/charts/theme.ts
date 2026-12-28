import { EventType } from "@airway/contract/derived/values";
import { useSyncExternalStore } from "react";

const SERIES_COUNT = 10;
const HEATMAP_STEPS = 5;
// Grid lines have 1 px dashes and 3 px gaps.
const DOTTED = [1, 3];
const AXIS_FONT_SIZE = 10;
const TOOLTIP_FONT_SIZE = 12;
const LINE_WIDTH = 1.4;

/** Resolves to an event type that has its own color in tokens.css. */
export type EventColor = "obstructive" | "central" | "hypopnea" | "unclassified";

/** Maps each event type that has its own color in tokens.css to the color's name. */
export const EVENT_COLORS: Partial<Record<string, EventColor>> = {
  [EventType.ObstructiveApnea]: "obstructive",
  [EventType.CentralApnea]: "central",
  [EventType.Hypopnea]: "hypopnea",
  [EventType.UnclassifiedApnea]: "unclassified",
};

/** Resolves to the name of a heatmap ramp in tokens.css. */
export type HeatmapRamp = "all" | EventColor;

/**
 * Resolves to the chart colors. Text, grid, and surface colors come from shadcn's theme in
 * base.css, and the others from tokens.css.
 *
 * - `echarts` is the theme that `EChart` passes to ECharts.
 * - `text` is `--foreground`, and `selected` is `--muted`.
 * - `background` and `card` are the colors of the two surfaces that a chart can be on. A chart fills a hollow
 *   shape with its surface's color.
 * - `series` lists the ten series colors, from `--color-series-1` to `--color-series-10`.
 * - `events` and `heatmap` are the colors that a chart sets on its own series and visual map.
 *   Each heatmap ramp lists the colors for 0, 1, 2, 3, and 4 or more events per hour.
 * - `marker` contains the colors of a marker's line and shape.
 */
export type ChartTheme = {
  echarts: Record<string, unknown>;
  text: string;
  background: string;
  card: string;
  selected: string;
  series: string[];
  events: Record<EventColor, string>;
  heatmap: Record<HeatmapRamp, string[]>;
  marker: { line: string; glyph: string };
};

let pixel: CanvasRenderingContext2D | null = null;

/**
 * Converts a CSS color to `rgba()` by painting it on a canvas. shadcn's theme writes colors as
 * `oklch()`, which ECharts can't parse when it computes a hover color.
 */
function toRgba(color: string): string {
  pixel ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });

  if (pixel === null) {
    return color;
  }

  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);

  const [red = 0, green = 0, blue = 0, alpha = 255] = pixel.getImageData(0, 0, 1, 1).data;

  return `rgba(${String(red)},${String(green)},${String(blue)},${String(alpha / 255)})`;
}

/** Reads each chart color from the page's computed style and builds a `ChartTheme`. */
function readTheme(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const readToken = (name: string): string => style.getPropertyValue(`--${name}`).trim();
  const readColor = (name: string): string => toRgba(readToken(name));

  const text = readColor("foreground");
  const muted = readColor("muted-foreground");
  const border = readColor("border");
  const fontFamily = readToken("font-sans");
  const series = Array.from({ length: SERIES_COUNT }, (_, index) =>
    readToken(`color-series-${String(index + 1)}`),
  );
  const readRamp = (name: HeatmapRamp): string[] =>
    Array.from({ length: HEATMAP_STEPS }, (_, step) =>
      readToken(`heatmap-${name}-${String(step)}`),
    );
  const heatmap: Record<HeatmapRamp, string[]> = {
    all: readRamp("all"),
    obstructive: readRamp("obstructive"),
    central: readRamp("central"),
    hypopnea: readRamp("hypopnea"),
    unclassified: readRamp("unclassified"),
  };
  const axis = {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: muted, fontSize: AXIS_FONT_SIZE, fontFamily },
    nameTextStyle: { color: muted, fontSize: AXIS_FONT_SIZE, fontFamily },
    splitLine: { lineStyle: { color: border, width: 1, type: DOTTED } },
  };

  return {
    echarts: {
      color: series,
      backgroundColor: "transparent",
      animation: false,
      textStyle: { color: text, fontFamily, fontSize: AXIS_FONT_SIZE },
      grid: { left: 0, right: 0, top: 8, bottom: 0 },
      line: { lineStyle: { width: LINE_WIDTH }, showSymbol: false },
      categoryAxis: axis,
      valueAxis: axis,
      timeAxis: axis,
      visualMap: { inRange: { color: heatmap.all } },
      // The tooltip looks like shadcn's Popover. `confine` keeps it inside the chart's box, because
      // a Card clips what overflows it.
      tooltip: {
        confine: true,
        backgroundColor: readColor("popover"),
        borderColor: border,
        borderWidth: 1,
        borderRadius: 8,
        padding: [6, 10],
        shadowBlur: 6,
        shadowOffsetY: 4,
        shadowColor: "rgb(0 0 0 / 0.1)",
        textStyle: {
          color: readColor("popover-foreground"),
          fontFamily,
          fontSize: TOOLTIP_FONT_SIZE,
        },
        axisPointer: { lineStyle: { color: muted, width: 1, type: "solid" } },
      },
    },
    text,
    background: readColor("background"),
    card: readColor("card"),
    selected: readColor("muted"),
    series,
    events: {
      obstructive: readToken("color-event-obstructive"),
      central: readToken("color-event-central"),
      hypopnea: readToken("color-event-hypopnea"),
      unclassified: readToken("color-event-unclassified"),
    },
    heatmap,
    marker: { line: readToken("color-marker-line"), glyph: readToken("color-marker-glyph") },
  };
}

const DARK = "(prefers-color-scheme: dark)";
// Holds the last theme that `readTheme` built. `key` records the color scheme and whether the chart
// font had loaded when `readTheme` ran. Either can change while no chart is mounted, so
// `getSnapshot` checks `key` against the current values before it returns the theme.
let cached: { key: string; theme: ChartTheme } | null = null;
// True once the chart font has loaded.
let fontLoaded = false;

/** Returns true when the browser can draw text in the page's `--font-sans` without a fallback. */
function checkFontLoaded(): boolean {
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim();

  return family === "" || document.fonts.check(`${String(AXIS_FONT_SIZE)}px ${family}`);
}

/**
 * Returns the theme for the current color scheme. Builds a new theme when the scheme has changed,
 * and once more when the chart font finishes loading. A canvas doesn't redraw its text when a web
 * font loads, so the new theme makes each chart redraw.
 */
function getSnapshot(): ChartTheme {
  fontLoaded ||= checkFontLoaded();

  const key = `${String(matchMedia(DARK).matches)} ${String(fontLoaded)}`;

  if (cached?.key !== key) {
    cached = { key, theme: readTheme() };
  }

  return cached.theme;
}

function subscribe(onChange: () => void): () => void {
  const query = matchMedia(DARK);

  query.addEventListener("change", onChange);
  document.fonts.addEventListener("loadingdone", onChange);

  return () => {
    query.removeEventListener("change", onChange);
    document.fonts.removeEventListener("loadingdone", onChange);
  };
}

/**
 * Returns the chart theme for the current color scheme and re-renders the caller when the scheme
 * changes or a font finishes loading.
 */
export function useChartTheme(): ChartTheme {
  return useSyncExternalStore(subscribe, getSnapshot);
}
