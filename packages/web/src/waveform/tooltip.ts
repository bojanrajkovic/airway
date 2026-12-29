import type { WaveformEvent } from "@airway/contract/api/waveform";
import { EVENT_COLORS } from "../charts/theme.ts";
import { getHoveredX, renderTooltipHtml, type Row } from "../charts/tooltip.ts";
import { formatNumber, formatSeconds, formatTimeRange } from "../lib/format.ts";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { getEventEnd, listEventNotes } from "./events.ts";
import type { TimeRange } from "./extent.ts";
import { LANES, type Lane } from "./lanes.ts";
import { WaveformSignal, type WaveformData, type WaveformPiece } from "./model.ts";

// The tooltip shows an event without a duration when the hovered time is within this share of the
// window's length from the event's time. On a plot 1,000 pixels wide, that's 4 pixels.
const NEAR_SHARE = 0.004;

/**
 * Returns a signal's lowest and highest values at `ms`, which is a time in epoch milliseconds.
 * Returns null when `ms` is outside every piece. In a piece of raw samples, both values are the
 * sample nearest to `ms`. In a piece with a range per bucket, they're the lowest and highest values
 * of the bucket that contains `ms`.
 */
export function valueAt(
  pieces: readonly WaveformPiece[],
  ms: number,
): [low: number, high: number] | null {
  for (const piece of pieces) {
    const offset = (ms - piece.start.epochMilliseconds) / piece.step;

    if (piece.kind === "samples") {
      const value = piece.values[Math.round(offset)];

      if (value !== undefined) {
        return [value, value];
      }
    } else {
      const low = piece.min[Math.floor(offset)];
      const high = piece.max[Math.floor(offset)];

      if (low !== undefined && high !== undefined) {
        return [low, high];
      }
    }
  }

  return null;
}

/**
 * Returns the events at `ms`, which is a time in epoch milliseconds. The result includes an event
 * with a duration when `ms` is between the event's start and end, inclusive. It includes an event
 * without a duration when `ms` is within `near` milliseconds of the event's time.
 */
export function eventsAt(
  events: readonly WaveformEvent[],
  ms: number,
  near: number,
): WaveformEvent[] {
  return events.filter((event) => {
    const at = event.ts.epochMilliseconds;

    return event.duration === null
      ? Math.abs(ms - at) <= near
      : ms >= at && ms <= getEventEnd(event);
  });
}

/**
 * Returns an event's tooltip row, which shows a square in the type's color, the type's name,
 * the event's duration, and the notes from `listEventNotes`.
 */
function buildEventRow(event: WaveformEvent): Row {
  const { type, duration } = event;
  const seconds = duration === null ? [] : [`${formatNumber(duration.total("seconds"), 0)} s`];

  return {
    label: formatValueLabel(type),
    value: [...seconds, ...listEventNotes(event)].join(" · "),
    marker: null,
    swatch: EVENT_COLORS[type] ?? "plain",
  };
}

/**
 * Returns a lane's tooltip row. The row shows one number when the lowest and highest values format
 * to the same text, and both numbers when they differ. It shows an en dash when `value` is null.
 */
function buildLaneRow({ name, decimals }: Lane, unit: string, value: [number, number] | null): Row {
  if (value === null) {
    return { label: name, value: "–", marker: null };
  }

  const [low, high] = value.map((bound) => formatNumber(bound, decimals));
  const numbers = low === high ? low : `${low ?? ""} – ${high ?? ""}`;

  return { label: name, value: [numbers, unit].filter(Boolean).join(" "), marker: null };
}

/** A night's recording gaps and disconnections, which the chart shades. */
export type ShadedStretches = Record<"gaps" | "disconnections", readonly TimeRange[]>;

/**
 * Returns one row, with start and end times, for each stretch within `near` milliseconds of `ms`.
 * Over a lane, the hovered time is the time of the nearest sample. A gap has no samples, so that
 * time can be outside the gap under the pointer.
 */
function buildStretchRows(
  label: string,
  stretches: readonly TimeRange[],
  { ms, near }: { ms: number; near: number },
  zone: string,
): Row[] {
  return stretches
    .filter(
      ({ from, to }) => ms >= from.epochMilliseconds - near && ms <= to.epochMilliseconds + near,
    )
    .map(({ from, to }) => ({ label, value: formatTimeRange(from, to, zone), marker: null }));
}

/**
 * Returns the formatter for the waveform chart's tooltip. The tooltip shows:
 *
 * - the hovered time in `zone` with seconds, and with hundredths of a second when flow has a piece
 *   of raw samples
 * - a row for each event that `eventsAt` returns for that time
 * - a row for each gap and disconnection at or near that time, with its start and end
 * - a row for each lane, with the signal's value at that time
 */
export function createWaveformTooltip(
  { signals, events }: WaveformData,
  range: TimeRange,
  zone: string,
  { gaps, disconnections }: ShadedStretches,
): (params: unknown) => string {
  const near = (range.to.epochMilliseconds - range.from.epochMilliseconds) * NEAR_SHARE;
  const hundredths = signals[WaveformSignal.Flow].pieces.some(({ kind }) => kind === "samples");

  return (params) => {
    const ms = getHoveredX(params);

    if (typeof ms !== "number") {
      return "";
    }

    return renderTooltipHtml(
      formatSeconds(Temporal.Instant.fromEpochMilliseconds(Math.round(ms)), zone, hundredths),
      [
        ...eventsAt(events, ms, near).map(buildEventRow),
        ...buildStretchRows("No recording", gaps, { ms, near }, zone),
        ...buildStretchRows("Hose disconnected", disconnections, { ms, near }, zone),
        ...LANES.map((lane) => {
          const { unit, pieces } = signals[lane.signal];

          return buildLaneRow(lane, unit, valueAt(pieces, ms));
        }),
      ],
    );
  };
}
