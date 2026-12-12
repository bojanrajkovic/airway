import type { WaveformData } from "@airway/contract/api/waveform";
import { useMemo } from "react";
import { EChart } from "../charts/EChart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import type { TimeRange } from "./extent.ts";
import { useWindowGestures } from "./useWindowGestures.ts";
import { lanesOption, signalsOption, timeOption, WAVEFORM_HEIGHT } from "./waveformOption.ts";

/**
 * Resolves to:
 *
 * - `data`: a window's signals
 * - `range`: the stretch of time that the chart's time axis covers
 * - `extent`: the night's extent, which limits how far a zoom or a pan moves the window
 * - `onMove`: the function that receives the next stretch for each zoom or pan event
 */
export type WaveformChartProps = {
  data: WaveformData;
  range: TimeRange;
  extent: TimeRange;
  onMove: (range: TimeRange) => void;
};

/**
 * Draws a window as an event band and four lanes (flow, pressure, leak, and flow limitation),
 * stacked over one time axis in the home zone. `lanesOption` describes the band and the lanes, and
 * `useWindowGestures` handles the wheel and touch gestures that zoom and pan.
 *
 * The chart merges two options into the option from `lanesOption`. A zoom or a pan changes
 * `range` many times a second. For each change, the chart merges the option from `timeOption`, so
 * ECharts moves the time axes and keeps the lanes' points. When `data` changes, the chart merges
 * the option from `signalsOption`, so ECharts sets the points without building the lanes again.
 */
export function WaveformChart({
  data,
  range,
  extent,
  onMove,
}: WaveformChartProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const gestures = useWindowGestures(range, extent, onMove);
  const times = formatTimeRange(range.from, range.to, zone);
  // `EChart` sets `option` or merges an option in `merge` again whenever a render passes a new
  // object, so each `useMemo` returns the same object until its inputs change.
  const lanes = useMemo(() => lanesOption(theme.text), [theme.text]);
  const signals = useMemo(() => signalsOption(data, theme), [data, theme]);
  const time = useMemo(() => timeOption(data, range, zone), [data, range, zone]);

  return (
    // With `pan-y`, the browser scrolls the page for a vertical touch drag and sends the other
    // touches to `useWindowGestures`.
    <div ref={gestures} style={{ touchAction: "pan-y" }}>
      <EChart
        aria-label={`Flow, pressure, leak, and flow limitation, ${times}`}
        height={WAVEFORM_HEIGHT}
        merge={[signals, time]}
        option={lanes}
      />
    </div>
  );
}
