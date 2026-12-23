import { EventType } from "@airway/contract/derived/values";
import { useSyncExternalStore } from "react";

const SERIES_COUNT = 10;
const HEATMAP_STEPS = 5;
// The mockups draw grid lines with 1 px dashes and 3 px gaps.
const DOTTED = [1, 3];

/** Resolves to an event type that has its own color token. */
export type EventColor = "obstructive" | "central" | "hypopnea" | "unclassified";

/** Maps each event type that has its own color token to the color's name. */
export const EVENT_COLORS: Partial<Record<string, EventColor>> = {
  [EventType.ObstructiveApnea]: "obstructive",
  [EventType.CentralApnea]: "central",
  [EventType.Hypopnea]: "hypopnea",
  [EventType.UnclassifiedApnea]: "unclassified",
};

/** Resolves to the name of a heatmap ramp in tokens.css. */
export type HeatmapRamp = "all" | EventColor;

/**
 * Resolves to the chart colors and sizes from tokens.css. `echarts` is the theme that `Chart`
 * passes to ECharts. `series` lists the ten series colors, from `--color-series-1` to
 * `--color-series-10`. `events` and `heatmap` are the colors that a chart sets on its own series
 * and visual map. Each heatmap ramp lists the colors for 0, 1, 2, 3, and 4 or more events per
 * hour. `marker` contains the colors of a marker's line and shape. `text` is `--color-text`,
 * `page` is `--color-page`, and `selected` is `--color-row-selected`.
 */
export type ChartTheme = {
  echarts: Record<string, unknown>;
  text: string;
  page: string;
  selected: string;
  series: string[];
  events: Record<EventColor, string>;
  heatmap: Record<HeatmapRamp, string[]>;
  marker: { line: string; glyph: string };
};

/**
 * Reads each chart token from the page's computed style and builds a `ChartTheme` from the values.
 */
function readTheme(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const readToken = (name: string): string => style.getPropertyValue(`--${name}`).trim();
  const readPixels = (name: string): number => Number.parseFloat(readToken(name));

  const text = readToken("color-text");
  const muted = readToken("color-text-muted");
  const page = readToken("color-page");
  const fontFamily = readToken("font-sans");
  const fontSize = readPixels("font-size-axis");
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
    axisLabel: { color: muted, fontSize, fontFamily },
    nameTextStyle: { color: muted, fontSize, fontFamily },
    splitLine: { lineStyle: { color: readToken("color-grid"), width: 1, type: DOTTED } },
  };

  return {
    echarts: {
      color: series,
      backgroundColor: "transparent",
      animation: false,
      textStyle: { color: text, fontFamily, fontSize },
      grid: { left: 0, right: 0, top: 8, bottom: 0 },
      line: { lineStyle: { width: readPixels("chart-line-width") }, showSymbol: false },
      categoryAxis: axis,
      valueAxis: axis,
      timeAxis: axis,
      visualMap: { inRange: { color: heatmap.all } },
      tooltip: {
        backgroundColor: page,
        borderColor: text,
        borderWidth: readPixels("rule-width"),
        borderRadius: readPixels("radius"),
        padding: [readPixels("space-4"), readPixels("space-8")],
        shadowBlur: 0,
        shadowColor: "transparent",
        textStyle: { color: text, fontFamily, fontSize: readPixels("font-size-caption") },
        axisPointer: { lineStyle: { color: muted, width: 1, type: "solid" } },
      },
    },
    text,
    page,
    selected: readToken("color-row-selected"),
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
// Holds the theme for the scheme it was read in. A scheme change while no chart is mounted leaves
// it stale, so `getSnapshot` compares the scheme before using it.
let cached: { dark: boolean; theme: ChartTheme } | null = null;

/** Returns the theme for the current color scheme, and reads the tokens when the scheme changed. */
function getSnapshot(): ChartTheme {
  const { matches } = matchMedia(DARK);

  if (cached?.dark !== matches) {
    cached = { dark: matches, theme: readTheme() };
  }

  return cached.theme;
}

function subscribe(onChange: () => void): () => void {
  const query = matchMedia(DARK);

  query.addEventListener("change", onChange);

  return () => {
    query.removeEventListener("change", onChange);
  };
}

/**
 * Returns the chart theme for the current color scheme and re-renders the caller when the scheme
 * changes.
 */
export function useChartTheme(): ChartTheme {
  return useSyncExternalStore(subscribe, getSnapshot);
}
