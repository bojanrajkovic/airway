import type { WaveformData } from "@airway/contract/api/waveform";
import { EChart } from "../charts/EChart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import type { TimeRange } from "./extent.ts";
import { useWindowGestures } from "./useWindowGestures.ts";
import { WAVEFORM_HEIGHT, waveformOption } from "./waveformOption.ts";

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
 * Draws a window's flow, pressure, leak, and flow limitation as lanes stacked over one time axis
 * in the home zone. `waveformOption` describes the lanes, and `useWindowGestures` handles the
 * wheel and touch gestures that zoom and pan.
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

  return (
    // With `pan-y`, the browser scrolls the page for a vertical touch drag and sends the other
    // touches to `useWindowGestures`.
    <div ref={gestures} style={{ touchAction: "pan-y" }}>
      <EChart
        aria-label={`Flow, pressure, leak, and flow limitation, ${times}`}
        height={WAVEFORM_HEIGHT}
        option={waveformOption(data, range, zone, theme.text)}
      />
    </div>
  );
}
