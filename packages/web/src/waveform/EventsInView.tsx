import type { WaveformEvent } from "@airway/contract/api/waveform";
import clsx from "clsx";
import { useId } from "react";
import { EVENT_COLORS } from "../charts/theme.ts";
import { formatMeasure, formatSeconds } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { Cell, Column, Row, Table, TableBody, TableHeader } from "../ui/aria/Table.tsx";
import { eventsIn } from "./events.ts";
import styles from "./EventsInView.module.css";
import type { TimeRange } from "./extent.ts";

/** Resolves to the night's events and the stretch that the table lists events for. */
export type EventsInViewProps = { events: readonly WaveformEvent[]; range: TimeRange };

/**
 * Renders a table of the events that overlap `range`, in time order, under the heading "Events in
 * view". Each row shows:
 *
 * - the event's `ts` in the home zone, with seconds. `ts` is the event's start, or the end of an
 *   event without a duration.
 * - a square in the event type's color and the type's name, followed by "mask off" for an event
 *   outside every mask-on period
 * - the event's duration in seconds, or an en dash for an event without a duration
 *
 * When no event overlaps the range, the section shows "No events in view." in place of the table.
 */
export function EventsInView({ events, range }: EventsInViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const titleId = useId();
  const rows = eventsIn(events, range).map((event, id) => ({ ...event, id }));

  return (
    <section aria-labelledby={titleId} className={styles.events}>
      <h2 className={styles.title} id={titleId}>
        Events in view
      </h2>
      {rows.length === 0 ? (
        <p className={styles.none}>No events in view.</p>
      ) : (
        <Table aria-labelledby={titleId}>
          <TableHeader>
            <Column isRowHeader>Time</Column>
            <Column>Event</Column>
            <Column>
              <span className={styles.lengthHead}>Length</span>
            </Column>
          </TableHeader>
          <TableBody items={rows}>
            {({ id, ts, type, duration, outsideMaskOn }) => (
              <Row id={id}>
                <Cell className={clsx("react-aria-Cell", styles.time)}>
                  {formatSeconds(ts, zone, false)}
                </Cell>
                <Cell>
                  <span className={styles.event}>
                    <span className={styles.swatch} data-color={EVENT_COLORS[type]} />
                    {formatValueLabel(type)}
                    {outsideMaskOn ? " · mask off" : null}
                  </span>
                </Cell>
                <Cell className={clsx("react-aria-Cell", styles.length)}>
                  {formatMeasure(duration?.total("seconds") ?? null, { unit: "s", decimals: 0 })}
                </Cell>
              </Row>
            )}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
