import type { WaveformEvent } from "@airway/contract/api/waveform";
import { cn } from "cn";
import { useId } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EVENT_COLORS, type EventColor } from "../charts/theme.ts";
import { formatMeasure, formatSeconds } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { eventsIn, listEventNotes } from "./events.ts";
import type { TimeRange } from "./extent.ts";

const SWATCHES: Record<EventColor, string> = {
  obstructive: "bg-event-obstructive",
  central: "bg-event-central",
  hypopnea: "bg-event-hypopnea",
  unclassified: "bg-event-unclassified",
};

/** Resolves to the night's events and the stretch that the table lists events for. */
export type EventsInViewProps = { events: readonly WaveformEvent[]; range: TimeRange };

/**
 * Renders a table of the events that overlap `range`, in time order, under the heading "Events in
 * view". Each row shows:
 *
 * - the event's `ts` in the home zone, with seconds. `ts` is the event's start, or the end of an
 *   event without a duration.
 * - a square in the event type's color, or in the text color for a type without its own color,
 *   and the type's name, followed by the notes from
 *   `listEventNotes`, such as "hose disconnected"
 * - the event's duration in seconds, or an en dash for an event without a duration
 *
 * When no event overlaps the range, the section shows "No events in view." in place of the table.
 */
export function EventsInView({ events, range }: EventsInViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const titleId = useId();
  const rows = eventsIn(events, range).map((event, id) => ({ ...event, id }));

  return (
    // The width limit keeps the three columns close together on a wide page.
    <section aria-labelledby={titleId} className="mt-3 flex max-w-xl flex-col gap-1 border-t pt-2">
      <h2 className="font-medium" id={titleId}>
        Events in view
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No events in view.</p>
      ) : (
        <Table aria-labelledby={titleId}>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Event</TableHead>
              <TableHead className="text-right">Length</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ id, ts, type, duration, ...event }) => {
              const color = EVENT_COLORS[type];

              return (
                <TableRow key={id}>
                  {/* The time names its row, so it's a row header with a body cell's look. */}
                  <th
                    className="p-2 text-left align-middle font-normal whitespace-nowrap tabular-nums"
                    scope="row"
                  >
                    {formatSeconds(ts, zone, false)}
                  </th>
                  <TableCell>
                    <span className="inline-flex items-center gap-2">
                      <span
                        className={cn(
                          "size-2 flex-none",
                          color === undefined ? "bg-foreground" : SWATCHES[color],
                        )}
                      />
                      {[formatValueLabel(type), ...listEventNotes(event)].join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMeasure(duration?.total("seconds") ?? null, { unit: "s", decimals: 0 })}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
