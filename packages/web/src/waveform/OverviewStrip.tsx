import type { WaveformOverview } from "@airway/contract/api/waveform";
import { Slider, SliderThumb, SliderTrack } from "react-aria-components/Slider";
import { pickInstantTicks } from "../charts/axes.ts";
import { EVENT_COLORS } from "../charts/theme.ts";
import { formatTime } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import type { TimeRange } from "./extent.ts";
import { panWindow } from "./moveWindow.ts";
import styles from "./OverviewStrip.module.css";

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
 *   color. The tick for an event type without a color token is in the text color.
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
    <section aria-label="Whole night" className={styles.strip}>
      <p className={styles.labels}>
        <span>{formatSessionsLabel(sessions.length)}</span>
        <span>
          Window {formatTime(range.from, zone)} – {formatTime(range.to, zone)}
        </span>
      </p>
      <Slider
        aria-label="Window position"
        maxValue={night}
        minValue={0}
        onChange={(value) => {
          onMove(panWindow(range, value - middle, extent));
        }}
        step={Math.max(1, Math.round(Math.min(night / STEPS_PER_NIGHT, length / STEPS_PER_WINDOW)))}
        value={middle}
      >
        <SliderTrack className={styles.track}>
          <svg aria-hidden="true" className={styles.night}>
            {events.map(({ ts, type }) => (
              <line
                className={styles.tick}
                data-color={EVENT_COLORS[type]}
                key={`${ts.toString()} ${type}`}
                x1={formatPercent(percentAt(ts))}
                x2={formatPercent(percentAt(ts))}
                y1="0"
                y2="9"
              />
            ))}
            {sessions.map(({ from, to }) => (
              <rect
                className={styles.session}
                height="8"
                key={from.toString()}
                width={formatPercent(percentAt(to) - percentAt(from))}
                x={formatPercent(percentAt(from))}
                y="13"
              />
            ))}
          </svg>
          {/* The page's CSP blocks inline style attributes in HTML but allows styles that React
              sets through the DOM. */}
          <SliderThumb
            className={styles.window}
            style={{ width: formatPercent((length / night) * 100) }}
          />
        </SliderTrack>
      </Slider>
      <svg aria-hidden="true" className={styles.times}>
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
