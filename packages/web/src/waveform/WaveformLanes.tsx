import type { WaveformData } from "@airway/contract/api/waveform";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button } from "../ui/aria/Button.tsx";
import { Pending } from "../ui/Pending.tsx";
import type { TimeRange } from "./extent.ts";
import { windowErrorText } from "./queries.ts";
import { WaveformChart } from "./WaveformChart.tsx";
import { WAVEFORM_HEIGHT } from "./waveformOption.ts";
import styles from "./WaveformLanes.module.css";

/**
 * Resolves to:
 *
 * - `range`: the stretch that the lanes show
 * - `extent`: the night's extent
 * - `windowQuery`: the `useQuery` result for the window that the page last fetched
 * - `onRetry`: the function that Retry calls
 * - `onMove`: the function that receives the next stretch for each zoom or pan event
 */
export type WaveformLanesProps = {
  range: TimeRange;
  extent: TimeRange;
  windowQuery: Pick<UseQueryResult<WaveformData, unknown>, "data" | "error" | "isFetching">;
  onRetry: () => void;
  onMove: (range: TimeRange) => void;
};

/**
 * Renders the lanes of the stretch's window:
 *
 * - Until the first window arrives, it reserves the lanes' height and shows "Loading…" after half
 *   a second.
 * - While the reader zooms or pans, and while a later window loads, it draws the previous window's
 *   signals on the new stretch's time axis.
 * - When a window fails, it shows the error and a Retry button in place of the lanes. It disables
 *   Retry while the window loads again.
 */
export function WaveformLanes({
  range,
  extent,
  windowQuery: { data, error, isFetching },
  onRetry,
  onMove,
}: WaveformLanesProps): React.JSX.Element {
  if (error !== null) {
    return (
      <div className={styles.error} role="alert">
        <h2 className={styles.title}>Couldn’t load the signals</h2>
        <p className={styles.message}>{windowErrorText(error)}</p>
        <Button isDisabled={isFetching} onPress={onRetry} variant="secondary">
          Retry
        </Button>
      </div>
    );
  }

  return data === undefined ? (
    // The page's CSP blocks inline style attributes in HTML but allows styles that React sets
    // through the DOM.
    <div style={{ minHeight: WAVEFORM_HEIGHT }}>
      <Pending />
    </div>
  ) : (
    <WaveformChart data={data} extent={extent} onMove={onMove} range={range} />
  );
}
