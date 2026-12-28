import type { NightAdjustment } from "@airway/contract/api/summary";
import { createLink } from "@tanstack/react-router";
import { Info } from "lucide-react";
import { Fragment } from "react";
import { Button } from "react-aria-components/Button";
import { EVENT_COLORS } from "../charts/theme.ts";
import { formatMeasure, formatTime } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { Dialog, DialogTrigger } from "../ui/aria/Dialog.tsx";
import { Link } from "../ui/aria/Link.tsx";
import { Popover } from "../ui/aria/Popover.tsx";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "../ui/Trace.tsx";
import { getRangeAround } from "../waveform/extent.ts";
import styles from "./AdjustmentsPopover.module.css";

const TimeLink = createLink(Link);
const LABEL = "How the AHI was adjusted";

const formatRemovedTime = (minutes: number): string =>
  minutes < 1
    ? formatMeasure(minutes * 60, { unit: "s", decimals: 0 })
    : formatMeasure(minutes, { unit: "min", decimals: 0 });

/** Returns what an adjustment removed, such as `−3 events, −4 min`. */
function formatRemoved({ events, minutes }: NightAdjustment): string {
  const time = `−${formatRemovedTime(minutes)}`;

  return events.length === 0
    ? time
    : `−${String(events.length)} ${events.length === 1 ? "event" : "events"}, ${time}`;
}

/**
 * Resolves to the popover's figures and the element that it opens under. `machine` and `adjusted`
 * are the two AHIs as text.
 */
type AdjustmentsPopoverProps = {
  night: Temporal.PlainDate;
  machine: string;
  adjusted: string;
  adjustments: readonly NightAdjustment[];
  anchor: React.RefObject<Element | null>;
};

/**
 * Renders an info button. Its popover starts with the machine's AHI, lists each adjustment and what
 * it removed, and ends with the adjusted AHI. An adjustment that excluded events opens to show
 * them. Each event's time links to the event in the waveform viewer.
 */
export function AdjustmentsPopover({
  night,
  machine,
  adjusted,
  adjustments,
  anchor,
}: AdjustmentsPopoverProps): React.JSX.Element {
  const zone = useHomeZone();

  return (
    <DialogTrigger>
      <Button aria-label={LABEL} className={styles.info}>
        <Info aria-hidden />
      </Button>
      <Popover className={styles.popover} hideArrow placement="bottom start" triggerRef={anchor}>
        <Dialog aria-label={LABEL} className={styles.dialog}>
          <Trace>
            <TraceLine>
              <TraceTitle>Machine’s AHI</TraceTitle>
              <span>{machine}</span>
            </TraceLine>
            {adjustments.map((adjustment) => {
              const line = (
                <TraceLine>
                  <TraceTitle>{formatValueLabel(adjustment.adjustment)}</TraceTitle>
                  <TraceDescription>{formatRemoved(adjustment)}</TraceDescription>
                </TraceLine>
              );

              return (
                <Fragment key={adjustment.adjustment}>
                  <hr className={styles.rule} />
                  {adjustment.events.length === 0 ? (
                    line
                  ) : (
                    <TraceCollapsible>
                      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
                      <TraceCollapsibleContent>
                        <ul className={styles.events}>
                          {adjustment.events.map(({ ts, type, duration }) => {
                            const { from, to } = getRangeAround(ts);

                            return (
                              <li className={styles.event} key={ts.toString()}>
                                <TimeLink
                                  params={{
                                    night: night.toString(),
                                    from: from.toString(),
                                    to: to.toString(),
                                  }}
                                  to="/waveform/$night/$from/$to"
                                >
                                  {formatTime(ts, zone)}
                                </TimeLink>
                                <span className={styles.type}>
                                  <span className={styles.swatch} data-color={EVENT_COLORS[type]} />
                                  {formatValueLabel(type)}
                                </span>
                                <span>
                                  {formatMeasure(duration.total("seconds"), {
                                    unit: "s",
                                    decimals: 0,
                                  })}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </TraceCollapsibleContent>
                    </TraceCollapsible>
                  )}
                </Fragment>
              );
            })}
            <hr className={styles.rule} />
            <strong>
              <TraceLine>
                <TraceTitle>Adjusted AHI</TraceTitle>
                <span>{adjusted}</span>
              </TraceLine>
            </strong>
          </Trace>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
