import { useMemo, useRef } from "react";
import { EChart } from "../charts/EChart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { gapsIn, type TimeRange } from "./extent.ts";
import type { WaveformData } from "./model.ts";
import { instantAt } from "./moveWindow.ts";
import { toDragSelection, getRangeBox } from "./selection.ts";
import { Shade } from "./Shade.tsx";
import { useWindowGestures } from "./useWindowGestures.ts";
import {
  buildLanesOption,
  buildSignalsOption,
  buildTimeOption,
  getWaveformHeight,
} from "./waveformOption.ts";

/**
 * Resolves to:
 *
 * - `data`: a window's signals
 * - `range`: the stretch of time that the chart's time axis covers
 * - `extent`: the night's extent, which limits how far a zoom or a pan moves the window
 * - `segments`: the time ranges of the night's recordings
 * - `disconnections`: the time ranges in which the hose was disconnected
 * - `selection`: the selected time range, or null
 * - `onMove`: the function that receives the next stretch for each zoom or pan event
 * - `onSelect`: the function that receives the selection for each event of a mouse drag, or null
 *   for a click
 */
type WaveformChartProps = {
  data: WaveformData;
  range: TimeRange;
  extent: TimeRange;
  segments: readonly TimeRange[];
  disconnections: readonly TimeRange[];
  selection: TimeRange | null;
  onMove: (range: TimeRange) => void;
  onSelect: (selection: TimeRange | null) => void;
};

// A press is a click while the pointer is less than this many pixels from where the press started.
// On a long stretch, one pixel covers more than a second, so `toDragSelection` returns a range for
// a click in which the mouse moves one pixel.
const DRAG_THRESHOLD_PX = 3;

/**
 * Draws a window as an event band and four lanes (flow, pressure, leak, and flow limitation),
 * stacked over one time axis in the home zone. `buildLanesOption` describes the band and the lanes,
 * and `useWindowGestures` handles the wheel and touch gestures that zoom and pan.
 *
 * The chart merges two options into the option from `buildLanesOption`. A zoom or a pan changes
 * `range` many times a second. For each change, the chart merges the option from `buildTimeOption`,
 * so ECharts moves the time axes and keeps the lanes' points. When `data` changes, the chart merges
 * the option from `buildSignalsOption`, so ECharts sets the points without building the lanes
 * again.
 *
 * A drag with the mouse's main button selects the time range between the drag's start and the
 * pointer. For each event of the drag, the chart calls `onSelect` with the result of
 * `toDragSelection`. When the mouse moves less than 3 pixels during a press, the press is a click,
 * and the chart calls `onSelect` with null. The chart draws `selection` as a box
 * over the band and the lanes. Behind the lanes, it shades each part of the night without a
 * recording and draws diagonal lines for each disconnection.
 */
export function WaveformChart({
  data,
  range,
  extent,
  segments,
  disconnections,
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
  const box = selection === null ? null : getRangeBox(selection, range);
  // `EChart` sets `option` or merges an option in `merge` again whenever a render passes a new
  // object, so each `useMemo` returns the same object until its inputs change.
  const lanes = useMemo(() => buildLanesOption(theme.text, rowHeight), [theme.text, rowHeight]);
  const signals = useMemo(() => buildSignalsOption(data, theme), [data, theme]);
  const gaps = useMemo(() => gapsIn(extent, segments), [extent, segments]);
  const time = useMemo(
    () => buildTimeOption(data, range, zone, { gaps, disconnections }),
    [data, range, zone, gaps, disconnections],
  );

  // Returns the instant under the pointer. For a pointer to the left or right of the chart, returns
  // the instant at the chart's nearer edge.
  const getInstantUnder = (event: React.PointerEvent<HTMLDivElement>): Temporal.Instant => {
    const { left, width } = event.currentTarget.getBoundingClientRect();

    return instantAt(range, Math.min(Math.max((event.clientX - left) / width, 0), 1));
  };

  const select = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (anchor.current !== null) {
      const { instant, x } = anchor.current;

      onSelect(
        Math.abs(event.clientX - x) < DRAG_THRESHOLD_PX
          ? null
          : toDragSelection(instant, getInstantUnder(event)),
      );
    }
  };

  return (
    <div
      ref={gestures}
      // With `touch-pan-y`, the browser scrolls the page for a vertical touch drag and sends the
      // other touches to `useWindowGestures`. A mouse drag across the lanes selects a time range,
      // so `select-none` stops the drag from selecting the page's text. `isolate` keeps the boxes
      // under the chart above the page's background.
      className="relative isolate touch-pan-y select-none"
      // The browser releases the pointer capture when the mouse button goes up and when the browser
      // cancels the drag, so every drag ends here.
      onLostPointerCapture={() => {
        anchor.current = null;
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button === 0) {
          anchor.current = { instant: getInstantUnder(event), x: event.clientX };
          // The chart keeps receiving the drag's events after the pointer leaves it.
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerMove={select}
      onPointerUp={select}
    >
      <EChart
        aria-label={`Flow, pressure, leak, and flow limitation, ${times}`}
        height={getWaveformHeight(rowHeight)}
        merge={[signals, time]}
        option={lanes}
      />
      {/* The selection box is in front of the gap shading, so a selection inside a gap stays visible.
          The diagonal lines for disconnections are in front of the selection box. */}
      {gaps.map((gap) => (
        <Shade
          className="border-dashed border-muted-foreground/50 bg-muted"
          key={gap.from.toString()}
          range={range}
          stretch={gap}
        >
          <span className="hidden @min-[6rem]:block">No recording</span>
        </Shade>
      ))}
      {box !== null && (
        // The box behind the selected time range. The chart's canvas is transparent, so the chart
        // draws the traces over the box.
        <div
          className="absolute inset-y-0 -z-10 border-x border-ring bg-muted"
          style={{
            left: `${(box.left * 100).toString()}%`,
            width: `${(box.width * 100).toString()}%`,
          }}
        />
      )}
      {disconnections.map((disconnection) => (
        <Shade
          className="border-marker-line bg-[repeating-linear-gradient(135deg,var(--border)_0_2px,transparent_2px_8px)]"
          key={disconnection.from.toString()}
          range={range}
          stretch={disconnection}
        >
          <span className="hidden bg-background px-1 @min-[9rem]:block">Hose disconnected</span>
        </Shade>
      ))}
    </div>
  );
}
