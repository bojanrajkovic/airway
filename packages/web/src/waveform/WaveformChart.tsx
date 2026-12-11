import type { WaveformData } from "@airway/contract/api/waveform";
import { EChart } from "../charts/EChart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import type { TimeRange } from "./extent.ts";
import { WAVEFORM_HEIGHT, waveformOption } from "./waveformOption.ts";

/** Resolves to a window's signals and the stretch of time that the chart's time axis covers. */
export type WaveformChartProps = { data: WaveformData; range: TimeRange };

/**
 * Draws a window's flow, pressure, leak, and flow limitation as lanes stacked over one time axis
 * in the home zone. `waveformOption` describes the lanes.
 */
export function WaveformChart({ data, range }: WaveformChartProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const times = formatTimeRange(range.from, range.to, zone);

  return (
    <EChart
      aria-label={`Flow, pressure, leak, and flow limitation, ${times}`}
      height={WAVEFORM_HEIGHT}
      option={waveformOption(data, range, zone, theme.text)}
    />
  );
}
