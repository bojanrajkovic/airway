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
  const token = (name: string): string => style.getPropertyValue(`--${name}`).trim();
  const pixels = (name: string): number => Number.parseFloat(token(name));

  const text = token("color-text");
  const muted = token("color-text-muted");
  const page = token("color-page");
  const fontFamily = token("font-sans");
  const fontSize = pixels("font-size-axis");
  const series = Array.from({ length: SERIES_COUNT }, (_, index) =>
    token(`color-series-${String(index + 1)}`),
  );
  const ramp = (name: HeatmapRamp): string[] =>
    Array.from({ length: HEATMAP_STEPS }, (_, step) => token(`heatmap-${name}-${String(step)}`));
  const heatmap: Record<HeatmapRamp, string[]> = {
    all: ramp("all"),
    obstructive: ramp("obstructive"),
    central: ramp("central"),
    hypopnea: ramp("hypopnea"),
    unclassified: ramp("unclassified"),
  };
  const axis = {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: muted, fontSize, fontFamily },
    nameTextStyle: { color: muted, fontSize, fontFamily },
    splitLine: { lineStyle: { color: token("color-grid"), width: 1, type: DOTTED } },
  };

  return {
    echarts: {
      color: series,
      backgroundColor: "transparent",
      animation: false,
      textStyle: { color: text, fontFamily, fontSize },
      grid: { left: 0, right: 0, top: 8, bottom: 0 },
      line: { lineStyle: { width: pixels("chart-line-width") }, showSymbol: false },
      categoryAxis: axis,
      valueAxis: axis,
      timeAxis: axis,
      visualMap: { inRange: { color: heatmap.all } },
      tooltip: {
        backgroundColor: page,
        borderColor: text,
        borderWidth: pixels("rule-width"),
        borderRadius: pixels("radius"),
        padding: [pixels("space-4"), pixels("space-8")],
        shadowBlur: 0,
        shadowColor: "transparent",
        textStyle: { color: text, fontFamily, fontSize: pixels("font-size-caption") },
        axisPointer: { lineStyle: { color: muted, width: 1, type: "solid" } },
      },
    },
    text,
    page,
    selected: token("color-row-selected"),
    series,
    events: {
      obstructive: token("color-event-obstructive"),
      central: token("color-event-central"),
      hypopnea: token("color-event-hypopnea"),
      unclassified: token("color-event-unclassified"),
    },
    heatmap,
    marker: { line: token("color-marker-line"), glyph: token("color-marker-glyph") },
  };
}

const DARK = "(prefers-color-scheme: dark)";
// Holds the theme for the scheme it was read in. A scheme change while no chart is mounted leaves
// it stale, so `snapshot` compares the scheme before using it.
let cached: { dark: boolean; theme: ChartTheme } | null = null;

/** Returns the theme for the current color scheme, and reads the tokens when the scheme changed. */
function snapshot(): ChartTheme {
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
  return useSyncExternalStore(subscribe, snapshot);
}
