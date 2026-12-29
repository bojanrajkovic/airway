import { Button } from "@/components/ui/button";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { Pending } from "../components/Pending.tsx";
import type { TimeRange } from "./extent.ts";
import type { WaveformData } from "./model.ts";
import { formatSignalsErrorText } from "./queries.ts";
import { WaveformChart } from "./WaveformChart.tsx";
import { getWaveformHeight } from "./waveformOption.ts";

/**
 * Describes the signals of the stretch that the lanes show:
 *
 * - `data`: the stretch's signals, or undefined until the night's recordings have loaded
 * - `error`: the error of a load that failed, or null
 * - `isFetching`: true while the recordings load
 */
type WindowSignals = { data: WaveformData | undefined; error: unknown; isFetching: boolean };

/**
 * Resolves to:
 *
 * - `range`: the stretch that the lanes show
 * - `extent`: the night's extent
 * - `signals`: the stretch's signals, or the state of the night's load
 * - `segments`: the time ranges of the night's recordings
 * - `disconnections`: the time ranges in which the hose was disconnected
 * - `selection`: the selected time range, or null
 * - `onRetry`: the function that Retry calls
 * - `onMove`: the function that receives the next stretch for each zoom or pan event
 * - `onSelect`: the function that receives the selection for each event of a mouse drag, or null
 *   for a click
 */
export type WaveformLanesProps = {
  range: TimeRange;
  extent: TimeRange;
  signals: WindowSignals;
  segments: readonly TimeRange[];
  disconnections: readonly TimeRange[];
  selection: TimeRange | null;
  onRetry: () => void;
  onMove: (range: TimeRange) => void;
  onSelect: (selection: TimeRange | null) => void;
};

/**
 * Renders the stretch's lanes, or the state of the night's load:
 *
 * - Until the night's recordings arrive, it reserves the lanes' height and shows "Loading…" after
 *   half a second.
 * - When the recordings fail to load, it shows the error and a Retry button in place of the lanes.
 *   It disables Retry while the recordings load again.
 * - When a load fails after the recordings have arrived, it still renders the lanes.
 */
export function WaveformLanes({
  range,
  extent,
  signals: { data, error, isFetching },
  segments,
  disconnections,
  selection,
  onRetry,
  onMove,
  onSelect,
}: WaveformLanesProps): React.JSX.Element {
  const rowHeight = useChartHeight();

  if (data !== undefined) {
    return (
      <WaveformChart
        data={data}
        disconnections={disconnections}
        extent={extent}
        onMove={onMove}
        onSelect={onSelect}
        range={range}
        segments={segments}
        selection={selection}
      />
    );
  }

  if (error !== null) {
    return (
      <div className="flex max-w-3xl flex-col items-start gap-2 py-3" role="alert">
        <h2 className="font-medium">Couldn’t load the signals</h2>
        {/* Keeps the line breaks of an error that the server writes on several lines. */}
        <p className="wrap-anywhere whitespace-pre-wrap">{formatSignalsErrorText(error)}</p>
        <Button disabled={isFetching} onClick={onRetry} variant="outline">
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div style={{ minHeight: getWaveformHeight(rowHeight) }}>
      <Pending />
    </div>
  );
}
