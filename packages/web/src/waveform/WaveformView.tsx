import { buildWaveformLink, type WaveformOverview } from "@airway/contract/api/waveform";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatNumber, formatTimeRange, formatNightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { CopyMessage } from "../components/CopyMessage.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { useCopyLink } from "../components/useCopyLink.ts";
import { AddNoteLink } from "./AddNoteLink.tsx";
import { EventNav } from "./EventNav.tsx";
import { EventsInView } from "./EventsInView.tsx";
import { gapsIn, getNightExtent, type TimeRange } from "./extent.ts";
import { OverviewStrip } from "./OverviewStrip.tsx";
import { getRangeBox } from "./selection.ts";
import { formatSessionLabel } from "./sessions.ts";
import { WaveformLanes, type WaveformLanesProps } from "./WaveformLanes.tsx";
import { WindowPresets } from "./WindowPresets.tsx";

const HINT = "grow shrink basis-60 text-xs text-muted-foreground";

/**
 * Resolves to a night's overview, the props that `WaveformLanes` takes, and `settled`. `range` is
 * the stretch that the viewer draws, which changes on every gesture event of a zoom or a pan.
 * `settled` is the stretch in the page's address, which changes when a zoom or a pan settles. The
 * view works out the night's extent from the overview.
 */
export type WaveformViewProps = { overview: WaveformOverview; settled: TimeRange } & Omit<
  WaveformLanesProps,
  "extent" | "disconnections" | "selection" | "onSelect"
>;

/**
 * Renders the waveform viewer for a stretch of one night:
 *
 * - The heading shows the night, and the line beside it shows the session and the stretch's times
 *   in the home time zone.
 * - "Copy link" copies the address of this night and stretch.
 * - `WindowPresets` has a button for each preset stretch, and pressing a button calls `onMove`.
 * - `EventNav` has the "Previous event" and "Next event" buttons, and pressing one calls `onMove`.
 * - One line lists each part of the stretch that no recording covers, and another lists each
 *   disconnection that overlaps the stretch.
 * - `WaveformLanes` draws the stretch's signals. A zoom or a pan on the lanes calls `onMove`.
 * - `OverviewStrip` shows where the stretch is in the whole night, and moving its box calls
 *   `onMove`.
 * - `AddNoteLink` opens the new note form with the night and a time range filled in. The range is
 *   the selection, or `settled` when there's no selection. The link is beside "Copy link" on a
 *   page at least 1024 pixels wide, and above the events on a narrower page.
 * - `EventsInView` lists the events in `settled`, so the table changes once per zoom or pan.
 *
 * A mouse drag across the lanes selects a time range, and a zoom or a pan leaves the selection
 * unchanged. A line above the lanes shows the selection's times and length. On a device whose main
 * pointer is a mouse, the line reads "Drag across the signals to select a time range" while
 * there's no selection. A click on the lanes or the Escape key clears the selection.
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
  const mouse = useMediaQuery("(pointer: fine)");
  const { message, copy } = useCopyLink();
  // The address has only the night and the stretch, so a link or a reload opens the viewer without a
  // selection.
  const [selection, setSelection] = useState<TimeRange | null>(null);
  const selected = selection !== null;
  const { night, sessions, segments, disconnections } = overview;
  const extent = getNightExtent(overview);
  const session = formatSessionLabel(sessions, range);
  const times = formatTimeRange(range.from, range.to, zone);
  const gaps = gapsIn(range, segments);
  const shown = disconnections.filter((one) => getRangeBox(one, range) !== null);
  const noteRange = selection ?? settled;
  const addNote =
    extent === null ? null : <AddNoteLink night={night} range={noteRange} selected={selected} />;

  useEffect(() => {
    if (!selected) {
      return undefined;
    }

    const clear = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setSelection(null);
      }
    };

    document.addEventListener("keydown", clear);

    return () => {
      document.removeEventListener("keydown", clear);
    };
  }, [selected]);

  return (
    <>
      {/* The buttons stay beside the heading at every width, and the heading wraps inside its own
          box. */}
      <div className="flex items-start justify-between gap-4 pb-4">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight">{formatNightLabel(night)}</h1>
          <p className="text-xs text-muted-foreground">
            {session === null ? times : `${session} · ${times}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CopyMessage message={message}>
            <Button
              variant="outline"
              onClick={() => {
                copy(`${window.location.origin}${buildWaveformLink({ night, ...range })}`);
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
          <section aria-label="Signals" className="flex flex-col gap-2 border-t pt-2">
            {/* The presets are at the row's left end, and the event buttons are at its right end.
                The text about the selection fills the space between them. On a phone, the text is
                too wide to fit beside the presets, so it wraps to its own line. */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b pb-2">
              <WindowPresets extent={extent} onMove={onMove} range={range} sessions={sessions} />
              {selection === null ? (
                mouse && <p className={HINT}>Drag across the signals to select a time range</p>
              ) : (
                <p className={HINT}>
                  Selected {formatTimeRange(selection.from, selection.to, zone)} ·{" "}
                  {formatNumber(selection.to.since(selection.from).total("seconds"), 0)} s · Esc
                  clears the selection
                </p>
              )}
              <EventNav events={overview.events} extent={extent} onMove={onMove} range={range} />
            </div>
            <WaveformLanes
              disconnections={disconnections}
              extent={extent}
              onMove={onMove}
              onRetry={onRetry}
              onSelect={setSelection}
              range={range}
              selection={selection}
              signals={signals}
            />
            {gaps.length > 0 && (
              <p className="text-xs text-muted-foreground">
                No recording{" "}
                {gaps.map(({ from, to }) => formatTimeRange(from, to, zone)).join(", ")}
              </p>
            )}
            {shown.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Hose disconnected{" "}
                {shown.map(({ from, to }) => formatTimeRange(from, to, zone)).join(", ")}
              </p>
            )}
          </section>
          <OverviewStrip extent={extent} onMove={onMove} overview={overview} range={range} />
          {/* The link is above the events table, so the number of events doesn't change its distance
              from the signals. On a phone, the link is as wide as the page. On a tablet, the link
              is as wide as its text, and the caption is beside it. */}
          {wide ? null : (
            <div className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:gap-3">
              {addNote}
              <p className="text-xs text-muted-foreground">
                Opens a note for {formatTimeRange(noteRange.from, noteRange.to, zone)}
              </p>
            </div>
          )}
          <EventsInView events={overview.events} range={settled} />
        </>
      )}
    </>
  );
}
