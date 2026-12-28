import type { WaveformOverview } from "@airway/contract/api/waveform";
import { Slider } from "@base-ui/react/slider";
import { cn } from "cn";
import { pickInstantTicks } from "../charts/axes.ts";
import { EVENT_COLORS, type EventColor } from "../charts/theme.ts";
import { formatTime } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import type { TimeRange } from "./extent.ts";
import { panWindow } from "./moveWindow.ts";

// The strip shows at most this many time labels. The limit is lower on a narrow page, where nine
// labels would overlap.
const NARROW_TICKS = 5;
const WIDE_TICKS = 9;
// A time label within this many percent of the strip's left end starts at its tick, and a label
// within this many percent of the right end ends at its tick. Every other label is centered on its
// tick.
const EDGE_PERCENT = 6;
// The slider moves the window's middle in steps. The night divides into at least this many steps,
// so a step is at most about a pixel of the strip, and a drag moves the window smoothly.
const STEPS_PER_NIGHT = 1000;
// The window also divides into at least this many steps, so an arrow key moves a short window by
// a tenth of its length.
const STEPS_PER_WINDOW = 10;

const TICKS: Record<EventColor, string> = {
  obstructive: "stroke-event-obstructive",
  central: "stroke-event-central",
  hypopnea: "stroke-event-hypopnea",
  unclassified: "stroke-event-unclassified",
};

/**
 * Resolves to:
 *
 * - `overview`: the night's sessions and events
 * - `extent`: the night's extent, drawn across the strip's full width
 * - `range`: the stretch that the viewer shows
 * - `onMove`: the function that receives the stretch each time the reader moves the box
 */
type OverviewStripProps = {
  overview: Pick<WaveformOverview, "sessions" | "events">;
  extent: TimeRange;
  range: TimeRange;
  onMove: (range: TimeRange) => void;
};

const lengthOf = ({ from, to }: TimeRange): number => to.epochMilliseconds - from.epochMilliseconds;

const formatSessionsLabel = (count: number): string => {
  if (count === 0) {
    return "Whole night";
  }

  return `Whole night · ${count === 1 ? "1 session" : `${count.toString()} sessions`}`;
};

const getLabelAnchor = (percent: number): "start" | "middle" | "end" => {
  if (percent < EDGE_PERCENT) {
    return "start";
  }

  return percent > 100 - EDGE_PERCENT ? "end" : "middle";
};

/**
 * Renders the whole night as a strip under the lanes:
 *
 * - A grey bar marks each session, and a tick above the bars marks each event in its type's
 *   color. The tick for an event type without its own color is in the text color.
 * - An outlined box marks the stretch that the viewer shows. The box is at least 6 pixels wide.
 * - The line above the strip shows the number of sessions and the stretch's times, and the line
 *   below it shows round times in the home zone.
 *
 * The box is the thumb of a slider whose value is the middle of the stretch. Dragging the box,
 * clicking the strip, and pressing an arrow key each move the stretch and keep its length. `onMove`
 * receives the moved stretch, which is inside `extent`.
 */
export function OverviewStrip({
  overview: { sessions, events },
  extent,
  range,
  onMove,
}: OverviewStripProps): React.JSX.Element {
  const zone = useHomeZone();
  const wide = useMediaQuery("(width >= 640px)");
  const night = lengthOf(extent);
  const length = lengthOf(range);
  const middle = range.from.epochMilliseconds - extent.from.epochMilliseconds + length / 2;
  const percentAt = (instant: Temporal.Instant): number =>
    ((instant.epochMilliseconds - extent.from.epochMilliseconds) / night) * 100;
  const formatPercent = (value: number): string => `${value.toString()}%`;

  return (
    <section aria-label="Whole night" className="mt-3 flex flex-col gap-1 border-t pt-2">
      <p className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <span>{formatSessionsLabel(sessions.length)}</span>
        <span>
          Window {formatTime(range.from, zone)} – {formatTime(range.to, zone)}
        </span>
      </p>
      <Slider.Root
        aria-label="Window position"
        max={night}
        min={0}
        onValueChange={(value) => {
          onMove(panWindow(range, value - middle, extent));
        }}
        step={Math.max(1, Math.round(Math.min(night / STEPS_PER_NIGHT, length / STEPS_PER_WINDOW)))}
        value={middle}
      >
        {/* The event ticks fill the top 9 px, and the session bars run from 13 px to 21 px. */}
        <Slider.Control className="relative h-6.5 cursor-pointer touch-none select-none">
          <svg aria-hidden="true" className="block size-full">
            {events.map(({ ts, type }) => {
              const color = EVENT_COLORS[type];

              return (
                <line
                  className={cn(
                    "stroke-[1.5]",
                    color === undefined ? "stroke-foreground" : TICKS[color],
                  )}
                  key={`${ts.toString()} ${type}`}
                  x1={formatPercent(percentAt(ts))}
                  x2={formatPercent(percentAt(ts))}
                  y1="0"
                  y2="9"
                />
              );
            })}
            {sessions.map(({ from, to }) => (
              <rect
                className="fill-muted-foreground/50"
                height="8"
                key={from.toString()}
                width={formatPercent(percentAt(to) - percentAt(from))}
                x={formatPercent(percentAt(from))}
                y="13"
              />
            ))}
          </svg>
          {/* The box around the stretch that the viewer shows. The slider centers the box on the
              stretch's middle and on the strip's height, and the top margin moves the box down
              onto the session bars. The minimum width keeps a 10-second stretch visible. */}
          <Slider.Thumb
            aria-label="Window position"
            className="mt-1 box-border h-3.5 min-w-1.5 cursor-grab border-2 border-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50 data-dragging:cursor-grabbing"
            style={{ width: formatPercent((length / night) * 100) }}
          />
        </Slider.Control>
      </Slider.Root>
      <svg
        aria-hidden="true"
        className="block h-3 w-full fill-muted-foreground text-xs tabular-nums"
      >
        {pickInstantTicks(extent.from, extent.to, zone, wide ? WIDE_TICKS : NARROW_TICKS).map(
          (tick) => (
            <text
              key={tick.toString()}
              textAnchor={getLabelAnchor(percentAt(tick))}
              x={formatPercent(percentAt(tick))}
              y="10"
            >
              {formatTime(tick, zone)}
            </text>
          ),
        )}
      </svg>
    </section>
  );
}
