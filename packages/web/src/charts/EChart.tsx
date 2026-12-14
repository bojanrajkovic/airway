import ReactEChartsCore from "echarts-for-react/lib/core";
import { useEffect, useLayoutEffect, useRef } from "react";
import { echarts, type ChartOption, type EChartsType } from "./echarts.ts";
import { useChartTheme } from "./theme.ts";

type EChartProps = {
  /** Describes what the chart shows. Screen readers can't read the canvas, so this is required. */
  "aria-label": string;
  /** The ID of an element, such as a table, that shows the chart's data as text. */
  "aria-describedby"?: string;
  /** The chart's height in pixels. The chart fills its container's width. */
  height: number;
  /** The whole ECharts option. Each new option replaces the one before it. */
  option: ChartOption;
  /**
   * Options that ECharts merges into the chart in order. Each option sets part of the chart, such
   * as an axis's range. A merge changes only the properties that the option sets, so it costs less
   * than a new `option`. `EChart` merges:
   *
   * - every option in the list when the chart becomes ready;
   * - every option in the list after each new `option` or theme;
   * - an option when a render passes a different object at that option's place in the list.
   *
   * Pass the same object until its content changes. ECharts redraws the chart once for all the
   * options that one render changes.
   */
  merge?: readonly ChartOption[];
  /** Receives the ECharts instance once, when the chart exists. */
  onReady?: (instance: EChartsType) => void;
  /**
   * Handles a key press while the chart has focus. With it, the chart joins the tab order and has
   * `role="application"`, so a screen reader passes the arrow keys to the chart.
   */
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  /** Runs when the chart loses focus. */
  onBlur?: () => void;
};

const NO_OPTIONS: readonly ChartOption[] = [];

/**
 * Merges into the chart the options in `merge` that changed. An option changed when it's a
 * different object from the option at the same place in `merged`. Only the last merge redraws the
 * chart, so several options cost one redraw.
 */
function mergeChanged(
  instance: EChartsType,
  merge: readonly ChartOption[],
  merged: readonly ChartOption[],
): void {
  const changed = merge.filter((option, index) => option !== merged[index]);

  for (const [index, option] of changed.entries()) {
    instance.setOption(option, { lazyUpdate: index < changed.length - 1 });
  }
}

// The `merge` options that `EChart` last merged into the chart, with the `option` and theme that
// the chart had then.
type Held = {
  option: ChartOption;
  theme: ReturnType<typeof useChartTheme>;
  merged: readonly ChartOption[];
};

/**
 * Draws an ECharts option in the theme from tokens.css. The chart redraws when the color scheme
 * changes, and it resizes with its container.
 */
export function EChart({
  height,
  option,
  merge = NO_OPTIONS,
  onReady,
  onKeyDown,
  onBlur,
  ...aria
}: EChartProps): React.JSX.Element {
  const theme = useChartTheme();
  const chart = useRef<EChartsType | null>(null);
  const held = useRef<Held | null>(null);
  const resizes = useRef<ResizeObserver | null>(null);

  // setTheme redraws the chart before the next paint. A theme prop would make echarts-for-react
  // dispose the chart and build a new one a few frames later.
  useLayoutEffect(() => {
    chart.current?.setTheme(theme.echarts);
  }, [theme]);

  // This layout effect runs after echarts-for-react has set a new `option` and after the effect
  // above has set a new theme, and before the browser paints.
  useLayoutEffect(() => {
    if (chart.current === null) {
      return;
    }

    // A new `option` or theme undoes every earlier merge.
    const kept = held.current?.option === option && held.current.theme === theme;

    mergeChanged(chart.current, merge, kept ? (held.current?.merged ?? NO_OPTIONS) : NO_OPTIONS);
    held.current = { option, theme, merged: merge };
  }, [merge, option, theme]);

  useEffect(
    () => () => {
      resizes.current?.disconnect();
    },
    [],
  );

  // ECharts stops painting a heatmap's cells after 15 ms and paints the rest in later frames, and
  // a later frame throws if echarts-for-react has already disposed the chart. A layout effect's
  // cleanup runs before the dispose. `clear` paints the chart empty, and that paint replaces the
  // unfinished paint.
  useLayoutEffect(
    () => () => {
      chart.current?.clear();
    },
    [],
  );

  return (
    <ReactEChartsCore
      // echarts-for-react's resizing ignores the first resize it sees, so a chart keeps its old
      // width when its container resizes right after it mounts. The observer below resizes the
      // chart instead.
      autoResize={false}
      echarts={echarts}
      onChartReady={(instance) => {
        chart.current = instance;
        instance.setTheme(theme.echarts);

        mergeChanged(instance, merge, NO_OPTIONS);
        held.current = { option, theme, merged: merge };

        onReady?.(instance);

        resizes.current?.disconnect();
        resizes.current = new ResizeObserver(() => {
          // echarts-for-react creates the chart with a fixed size, and `auto` replaces that size
          // with the container's size.
          instance.resize({ width: "auto", height: "auto" });
        });
        resizes.current.observe(instance.getDom());
      }}
      option={option}
      notMerge
      // echarts-for-react measures the container with a temporary chart before it creates the real
      // one. An option set on the temporary chart would draw without the theme, so updates wait
      // until the real chart is ready. The real chart starts with the latest option.
      shouldSetOption={() => chart.current !== null}
      style={{ height }}
      // An <img> can't contain a canvas, so the container sets role="img" and screen readers
      // announce its aria-label. A chart with onKeyDown sets role="application" so screen readers
      // pass it the arrow keys.
      role={onKeyDown === undefined ? "img" : "application"}
      {...(onKeyDown === undefined ? {} : { tabIndex: 0, onKeyDown })}
      {...(onBlur === undefined ? {} : { onBlur })}
      {...aria}
    />
  );
}
