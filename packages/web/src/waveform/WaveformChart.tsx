import type { WaveformData } from "@airway/contract/api/waveform";
import { useMemo, useRef } from "react";
import { EChart } from "../charts/EChart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import type { TimeRange } from "./extent.ts";
import { instantAt } from "./moveWindow.ts";
import { dragSelection, selectionBox } from "./selection.ts";
import { useWindowGestures } from "./useWindowGestures.ts";
import styles from "./WaveformChart.module.css";
import { lanesOption, signalsOption, timeOption, waveformHeight } from "./waveformOption.ts";

/**
 * Resolves to:
 *
 * - `data`: a window's signals
 * - `range`: the stretch of time that the chart's time axis covers
 * - `extent`: the night's extent, which limits how far a zoom or a pan moves the window
 * - `selection`: the selected time range, or null
 * - `onMove`: the function that receives the next stretch for each zoom or pan event
 * - `onSelect`: the function that receives the selection for each event of a mouse drag, or null
 *   for a click
 */
export type WaveformChartProps = {
  data: WaveformData;
  range: TimeRange;
  extent: TimeRange;
  selection: TimeRange | null;
  onMove: (range: TimeRange) => void;
  onSelect: (selection: TimeRange | null) => void;
};

// A press is a click while the pointer is less than this many pixels from where the press started.
// On a long stretch, one pixel covers more than a second, so `dragSelection` returns a range for a
// click in which the mouse moves one pixel.
const DRAG_THRESHOLD_PX = 3;

/**
 * Draws a window as an event band and four lanes (flow, pressure, leak, and flow limitation),
 * stacked over one time axis in the home zone. `lanesOption` describes the band and the lanes, and
 * `useWindowGestures` handles the wheel and touch gestures that zoom and pan.
 *
 * The chart merges two options into the option from `lanesOption`. A zoom or a pan changes
 * `range` many times a second. For each change, the chart merges the option from `timeOption`, so
 * ECharts moves the time axes and keeps the lanes' points. When `data` changes, the chart merges
 * the option from `signalsOption`, so ECharts sets the points without building the lanes again.
 *
 * A drag with the mouse's main button selects the time range between the drag's start and the
 * pointer. For each event of the drag, the chart calls `onSelect` with the result of
 * `dragSelection`. When the mouse moves less than 3 pixels during a press, the press is a click,
 * and the chart calls `onSelect` with null. The chart draws `selection` as a box over the band and the lanes.
 */
export function WaveformChart({
  data,
  range,
  extent,
  selection,
  onMove,
  onSelect,
}: WaveformChartProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const rowHeight = useChartHeight();
  const gestures = useWindowGestures(range, extent, onMove);
  // The instant and the x position where the current mouse drag started, or null when no drag is
  // in progress.
  const anchor = useRef<{ instant: Temporal.Instant; x: number } | null>(null);
  const times = formatTimeRange(range.from, range.to, zone);
  const box = selection === null ? null : selectionBox(selection, range);
  // `EChart` sets `option` or merges an option in `merge` again whenever a render passes a new
  // object, so each `useMemo` returns the same object until its inputs change.
  const lanes = useMemo(() => lanesOption(theme.text, rowHeight), [theme.text, rowHeight]);
  const signals = useMemo(() => signalsOption(data, theme), [data, theme]);
  const time = useMemo(() => timeOption(data, range, zone), [data, range, zone]);

  // Returns the instant under the pointer. For a pointer to the left or right of the chart, returns
  // the instant at the chart's nearer edge.
  const instantUnder = (event: React.PointerEvent<HTMLDivElement>): Temporal.Instant => {
    const { left, width } = event.currentTarget.getBoundingClientRect();

    return instantAt(range, Math.min(Math.max((event.clientX - left) / width, 0), 1));
  };

  const select = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (anchor.current !== null) {
      const { instant, x } = anchor.current;

      onSelect(
        Math.abs(event.clientX - x) < DRAG_THRESHOLD_PX
          ? null
          : dragSelection(instant, instantUnder(event)),
      );
    }
  };

  return (
    <div
      ref={gestures}
      className={styles.chart}
      // The browser releases the pointer capture when the mouse button goes up and when the browser
      // cancels the drag, so every drag ends here.
      onLostPointerCapture={() => {
        anchor.current = null;
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button === 0) {
          anchor.current = { instant: instantUnder(event), x: event.clientX };
          // The chart keeps receiving the drag's events after the pointer leaves it.
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerMove={select}
      onPointerUp={select}
    >
      <EChart
        aria-label={`Flow, pressure, leak, and flow limitation, ${times}`}
        height={waveformHeight(rowHeight)}
        merge={[signals, time]}
        option={lanes}
      />
      {box !== null && (
        // The page's CSP blocks inline style attributes in HTML but allows styles that React sets
        // through the DOM.
        <div
          className={styles.selection}
          style={{
            left: `${(box.left * 100).toString()}%`,
            width: `${(box.width * 100).toString()}%`,
          }}
        />
      )}
    </div>
  );
}
