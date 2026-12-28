import type { NightAdjustment } from "@airway/contract/api/summary";
import { Link } from "@tanstack/react-router";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { EVENT_COLORS, type EventColor } from "../charts/theme.ts";
import { formatMeasure, formatSeconds } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { getRangeAround } from "../waveform/extent.ts";

const LABEL = "How the AHI was adjusted";
// shadcn's Trace fades a description to 70%, which is below the 4.5:1 contrast that text needs.
const DESCRIPTION = "text-muted-foreground";
const SWATCH_CLASSES: Record<EventColor, string> = {
  obstructive: "bg-event-obstructive",
  central: "bg-event-central",
  hypopnea: "bg-event-hypopnea",
  unclassified: "bg-event-unclassified",
};

const formatRemovedTime = (minutes: number): string =>
  minutes < 1
    ? formatMeasure(minutes * 60, { unit: "s", decimals: 0 })
    : formatMeasure(minutes, { unit: "min", decimals: 0 });

/**
 * Returns what an adjustment removed, such as `−3 events, −4 min`. Omits the event count or the time
 * when it's zero.
 */
const formatRemoved = ({ events: { length }, minutes }: NightAdjustment): string =>
  [
    ...(length > 0 ? [`−${String(length)} ${length === 1 ? "event" : "events"}`] : []),
    ...(minutes > 0 ? [`−${formatRemovedTime(minutes)}`] : []),
  ].join(", ");

/**
 * Resolves to the popover's figures. `machine` and `adjusted` are the two AHIs as text. `adjusted`
 * is null when the adjustments leave too little usage for an AHI.
 */
type AdjustmentsPopoverProps = {
  night: Temporal.PlainDate;
  machine: string;
  adjusted: string | null;
  adjustments: readonly NightAdjustment[];
};

/**
 * Renders an info button. Its popover starts with the machine's AHI, lists each adjustment and what
 * it removed, and ends with the adjusted AHI. If an adjustment excluded events, its line expands to
 * list them. Each event's time links to the event in the waveform viewer.
 */
export function AdjustmentsPopover({
  night,
  machine,
  adjusted,
  adjustments,
}: AdjustmentsPopoverProps): React.JSX.Element {
  const zone = useHomeZone();

  return (
    <Popover>
      <PopoverTrigger
        render={
          // The negative margin keeps the caption's line as tall as the other captions.
          <Button
            aria-label={LABEL}
            className="-my-1 text-muted-foreground"
            size="icon-xs"
            variant="ghost"
          />
        }
      >
        <Info aria-hidden />
      </PopoverTrigger>
      {/* Below 640 px, the popover is as wide as the page inside its gutters. */}
      <PopoverContent align="start" aria-label={LABEL} className="w-80 max-sm:w-[calc(100vw-2rem)]">
        <Trace>
          <TraceLine>
            <TraceTitle>Machine’s AHI</TraceTitle>
            <span>{machine}</span>
          </TraceLine>
          {adjustments.map((adjustment) => {
            const line = (
              <TraceLine>
                <TraceTitle>{formatValueLabel(adjustment.adjustment)}</TraceTitle>
                <TraceDescription className={DESCRIPTION}>
                  {formatRemoved(adjustment)}
                </TraceDescription>
              </TraceLine>
            );

            return adjustment.events.length === 0 ? (
              <div key={adjustment.adjustment}>{line}</div>
            ) : (
              <TraceCollapsible key={adjustment.adjustment}>
                <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
                <TraceCollapsibleContent>
                  <ul className="flex flex-col gap-1">
                    {adjustment.events.map(({ ts, type, duration }) => {
                      const { from, to } = getRangeAround(ts);
                      const color = EVENT_COLORS[type];

                      return (
                        <li className="flex items-baseline gap-3" key={ts.toString()}>
                          <Link
                            className="underline underline-offset-4 hover:text-foreground"
                            params={{
                              night: night.toString(),
                              from: from.toString(),
                              to: to.toString(),
                            }}
                            to="/waveform/$night/$from/$to"
                          >
                            {formatSeconds(ts, zone, false)}
                          </Link>
                          <span className="flex flex-1 items-baseline gap-2">
                            <span
                              className={`size-2 shrink-0 ${color === undefined ? "bg-foreground" : SWATCH_CLASSES[color]}`}
                            />
                            {formatValueLabel(type)}
                          </span>
                          <span>
                            {formatMeasure(duration.total("seconds"), { unit: "s", decimals: 0 })}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </TraceCollapsibleContent>
              </TraceCollapsible>
            );
          })}
          <TraceLine className="font-medium text-foreground">
            <TraceTitle>Adjusted AHI</TraceTitle>
            {adjusted === null ? (
              <TraceDescription className={DESCRIPTION}>
                Too little usage left for an AHI
              </TraceDescription>
            ) : (
              <span>{adjusted}</span>
            )}
          </TraceLine>
        </Trace>
      </PopoverContent>
    </Popover>
  );
}
