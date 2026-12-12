import { waveformLink, type WaveformOverview } from "@airway/contract/api/waveform";
import { formatTimeRange, nightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { Button } from "../ui/aria/Button.tsx";
import { CopyMessage } from "../ui/CopyMessage.tsx";
import { EmptyState } from "../ui/EmptyState.tsx";
import { useCopyLink } from "../ui/useCopyLink.ts";
import { AddNoteLink } from "./AddNoteLink.tsx";
import { EventNav } from "./EventNav.tsx";
import { EventsInView } from "./EventsInView.tsx";
import { gapsIn, nightExtent, type TimeRange } from "./extent.ts";
import { OverviewStrip } from "./OverviewStrip.tsx";
import { sessionLabel } from "./sessions.ts";
import { WaveformLanes, type WaveformLanesProps } from "./WaveformLanes.tsx";
import styles from "./WaveformView.module.css";
import { WindowPresets } from "./WindowPresets.tsx";

/**
 * Resolves to a night's overview, the props that `WaveformLanes` takes, and `settled`. `range` is
 * the stretch that the viewer draws, which changes on every gesture event of a zoom or a pan.
 * `settled` is the stretch in the page's address, which changes when a zoom or a pan settles. The
 * view works out the night's extent from the overview.
 */
export type WaveformViewProps = { overview: WaveformOverview; settled: TimeRange } & Omit<
  WaveformLanesProps,
  "extent"
>;

/**
 * Renders the waveform viewer for a stretch of one night:
 *
 * - The heading shows the night, and the line beside it shows the session and the stretch's times
 *   in the home time zone.
 * - "Copy link" copies the address of this night and stretch.
 * - `WindowPresets` has a button for each preset stretch, and pressing a button calls `onMove`.
 * - `EventNav` has the "Previous event" and "Next event" buttons, and pressing one calls `onMove`.
 * - One line lists each part of the stretch that no recording covers.
 * - `WaveformLanes` draws the stretch's signals. A zoom or a pan on the lanes calls `onMove`.
 * - `OverviewStrip` shows where the stretch is in the whole night, and moving its box calls
 *   `onMove`.
 * - `EventsInView` lists the events in `settled`, so the table changes once per zoom or pan.
 * - `AddNoteLink` opens the new note form with the night and `settled` filled in. The link is
 *   beside "Copy link" on a page at least 1024 pixels wide, and under the events on a narrower
 *   page.
 *
 * For a night without sessions or recordings, the viewer shows "No recordings for this night" in
 * place of the signals and omits the "Add note" link.
 */
export function WaveformView({
  overview,
  range,
  settled,
  signals,
  onRetry,
  onMove,
}: WaveformViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const wide = useMediaQuery("(width >= 1024px)");
  const { message, copy } = useCopyLink();
  const { night, sessions, segments } = overview;
  const extent = nightExtent(overview);
  const session = sessionLabel(sessions, range);
  const times = formatTimeRange(range.from, range.to, zone);
  const gaps = gapsIn(range, segments);
  const addNote = extent === null ? null : <AddNoteLink night={night} range={settled} />;

  return (
    <>
      <div className={styles.head}>
        <div className={styles.heading}>
          <h1 className={styles.title}>{nightLabel(night)}</h1>
          <p className={styles.range}>{session === null ? times : `${session} · ${times}`}</p>
        </div>
        <div className={styles.actions}>
          <CopyMessage message={message}>
            <Button
              variant="secondary"
              onPress={() => {
                copy(`${window.location.origin}${waveformLink({ night, ...range })}`);
              }}
            >
              Copy link
            </Button>
          </CopyMessage>
          {wide ? addNote : null}
        </div>
      </div>
      {extent === null ? (
        <EmptyState title="No recordings for this night">
          airway imported this night without any sessions or recordings.
        </EmptyState>
      ) : (
        <>
          <section aria-label="Signals" className={styles.signals}>
            <div className={styles.controls}>
              <WindowPresets extent={extent} onMove={onMove} range={range} sessions={sessions} />
              <EventNav events={overview.events} extent={extent} onMove={onMove} range={range} />
            </div>
            {gaps.length > 0 && (
              <p className={styles.gaps}>
                No recording{" "}
                {gaps.map(({ from, to }) => formatTimeRange(from, to, zone)).join(", ")}
              </p>
            )}
            <WaveformLanes
              extent={extent}
              onMove={onMove}
              onRetry={onRetry}
              range={range}
              signals={signals}
            />
          </section>
          <OverviewStrip extent={extent} onMove={onMove} overview={overview} range={range} />
          <EventsInView events={overview.events} range={settled} />
          {wide ? null : (
            <div className={styles.addNote}>
              {addNote}
              <p className={styles.caption}>
                Opens a note for {formatTimeRange(settled.from, settled.to, zone)}
              </p>
            </div>
          )}
        </>
      )}
    </>
  );
}
