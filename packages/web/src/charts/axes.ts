import { SummaryStep } from "@airway/contract/api/summary";
import {
  formatDateRange,
  formatInstant,
  formatTime,
  formatWallTime,
  nightLabel,
  shortNightLabel,
} from "../lib/format.ts";
import type { Marker } from "./markers.ts";

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
// Each step divides an hour or a day evenly, so its ticks fall on round wall-clock times.
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720];
// When every step in `TICK_STEPS` produces more than `maxTicks` ticks, `instantTicks` returns every
// nth midnight, with n from this list. When n is a multiple of seven, every tick falls on the same
// weekday.
const DAY_STRIDES = [1, 2, 3, 4, 7, 14, 28, 56, 91, 182, 365];
// A night runs from noon to noon, and the night when clocks fall back has 25 hours.
const LONGEST_NIGHT_HOURS = 25;
const MIDNIGHT = new Temporal.PlainTime();
const DISAMBIGUATIONS = ["earlier", "later"] as const;

/**
 * Resolves to a chart's time axis. An `instant` axis runs from `from` to `to`. A `night` axis has
 * one category for each bucket of the summary step, and `buckets` lists each bucket's first night
 * in order. `markers` lists the settings changes and notes that `Chart` marks. On a `night` axis,
 * `Chart` marks each one on the bucket that contains its night. On an `instant` axis, it marks each
 * one on the first bucket in its night that has data.
 * An `hour` axis has one category for each hour of the night, such as 21 or 3, in order.
 */
export type TimeAxis =
  | { kind: "instant"; from: Temporal.Instant; to: Temporal.Instant; markers?: Marker[] }
  | { kind: "night"; step: SummaryStep; buckets: Temporal.PlainDate[]; markers?: Marker[] }
  | { kind: "hour"; hours: number[] };

/**
 * Returns the instants from `from` to `to` whose wall time in `zone` is a multiple of `step`
 * minutes.
 */
function ticksEvery(
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
  step: number,
): Temporal.Instant[] {
  const ticks: Temporal.Instant[] = [];
  const lastDay = to.toZonedDateTimeISO(zone).toPlainDate();

  for (
    let day = from.toZonedDateTimeISO(zone).toPlainDate();
    Temporal.PlainDate.compare(day, lastDay) <= 0;
    day = day.add({ days: 1 })
  ) {
    for (let minute = 0; minute < MINUTES_PER_DAY; minute += step) {
      const wall = day.toPlainDateTime({
        hour: Math.floor(minute / MINUTES_PER_HOUR),
        minute: minute % MINUTES_PER_HOUR,
      });

      // A wall time that repeats when clocks fall back maps to two instants. A wall time that
      // clocks skip maps to a different wall time, so the `equals` check drops it.
      for (const disambiguation of DISAMBIGUATIONS) {
        const zoned = wall.toZonedDateTime(zone, { disambiguation });
        const instant = zoned.toInstant();
        const inRange =
          Temporal.Instant.compare(instant, from) >= 0 &&
          Temporal.Instant.compare(instant, to) <= 0;
        const repeat = ticks.at(-1)?.equals(instant) === true;

        if (inRange && !repeat && zoned.toPlainDateTime().equals(wall)) {
          ticks.push(instant);
        }
      }
    }
  }

  return ticks;
}

/**
 * Returns up to `maxTicks` instants from `from` to `to` that fall on round wall-clock times in
 * `zone`: whole minutes, whole hours, or midnight. It picks the smallest step that produces at
 * most `maxTicks` ticks. On the fall-back night, with an hourly step, it places a tick at each of
 * the two 01:00s. When every step shorter than a day produces too many ticks, it returns every nth
 * midnight, counting from the first. n is the smallest value in `DAY_STRIDES` that produces at
 * most `maxTicks` ticks.
 */
export function instantTicks(
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
  maxTicks: number,
): Temporal.Instant[] {
  const minutes = from.until(to).total("minutes");

  for (const step of TICK_STEPS) {
    if (minutes / step <= maxTicks) {
      const ticks = ticksEvery(from, to, zone, step);

      if (ticks.length <= maxTicks) {
        return ticks;
      }
    }
  }

  const midnights = ticksEvery(from, to, zone, MINUTES_PER_DAY);
  const stride =
    DAY_STRIDES.find((days) => Math.ceil(midnights.length / days) <= maxTicks) ??
    DAY_STRIDES.at(-1) ??
    1;

  return midnights.filter((_, index) => index % stride === 0);
}

/**
 * Returns whether clocks in `zone` change between `from` and `to`, as on a fall-back night.
 */
export function hasClockChange(
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
): boolean {
  const next = from.toZonedDateTimeISO(zone).getTimeZoneTransition("next");

  return next !== null && Temporal.Instant.compare(next.toInstant(), to) <= 0;
}

type InstantRange = { from: Temporal.Instant; to: Temporal.Instant };

/**
 * Returns whether an instant axis covers more than one night. On an axis that long, a time alone
 * is ambiguous.
 */
const spansNights = ({ from, to }: InstantRange): boolean =>
  from.until(to).total("hours") > LONGEST_NIGHT_HOURS;

/**
 * Formats `instant` as a time on an instant axis: the time alone, such as `3:00 AM`, or the time
 * and the zone's abbreviation, such as `1:00 AM EST`, when clocks change within the axis's range.
 */
function instantTime(axis: InstantRange, instant: Temporal.Instant, zone: string): string {
  return hasClockChange(axis.from, axis.to, zone)
    ? formatInstant(instant, zone)
    : formatTime(instant, zone);
}

/**
 * Returns the label for the tick at `epochMilliseconds` on an instant axis. On an axis that covers
 * more than one night, a tick at midnight shows its date, such as `Nov 24`. Any other tick shows
 * its time, as `instantTime` formats it.
 */
function instantLabel(axis: InstantRange, epochMilliseconds: number, zone: string): string {
  const instant = Temporal.Instant.fromEpochMilliseconds(epochMilliseconds);
  const wall = instant.toZonedDateTimeISO(zone);

  return spansNights(axis) && wall.toPlainTime().equals(MIDNIGHT)
    ? shortNightLabel(wall.toPlainDate())
    : instantTime(axis, instant, zone);
}

/**
 * Returns the tooltip's title for the instant at `epochMilliseconds` on an instant axis. The title
 * is the instant's time, as `instantTime` formats it. On an axis that covers more than one night,
 * the title starts with the date, such as `Nov 24, 3:00 AM`.
 */
function instantTitle(axis: InstantRange, epochMilliseconds: number, zone: string): string {
  const instant = Temporal.Instant.fromEpochMilliseconds(epochMilliseconds);
  const time = instantTime(axis, instant, zone);

  return spansNights(axis)
    ? `${shortNightLabel(instant.toZonedDateTimeISO(zone).toPlainDate())}, ${time}`
    : time;
}

/**
 * Returns the label for an hour of the night, formatted for the locale. In US English, the label
 * for 3 is `3:00 AM`.
 */
export const hourLabel = (hour: number): string => formatWallTime(new Temporal.PlainTime(hour));

/** Returns the last night of the bucket that starts on `start`. */
function lastNight(start: Temporal.PlainDate, step: SummaryStep): Temporal.PlainDate {
  switch (step) {
    case SummaryStep.Night:
      return start;
    case SummaryStep.Week:
      return start.add({ days: 6 });
    case SummaryStep.Month:
      return start.with({ day: start.daysInMonth });
  }
}

/**
 * Returns the ECharts option for `axis`. The option labels an instant with its time in `zone`, such
 * as `3:00 AM`, and adds the zone's abbreviation when clocks change within the range. On an instant
 * axis that covers more than one night, it labels a tick at midnight with its date. It labels a night with
 * `shortNightLabel`, such as `Nov 24`, and an hour with `hourLabel`.
 */
export function axisOption(axis: TimeAxis, zone: string, maxTicks: number): TimeAxisOption {
  switch (axis.kind) {
    case "instant":
      return {
        type: "time",
        min: axis.from.epochMilliseconds,
        max: axis.to.epochMilliseconds,
        axisLabel: {
          customValues: instantTicks(axis.from, axis.to, zone, maxTicks).map(
            (tick) => tick.epochMilliseconds,
          ),
          formatter: (value: number) => instantLabel(axis, value, zone),
          hideOverlap: true,
        },
      };
    case "night":
      return {
        type: "category",
        data: axis.buckets.map((night) => night.toString()),
        axisLabel: {
          formatter: (value: string) => shortNightLabel(Temporal.PlainDate.from(value)),
          hideOverlap: true,
        },
      };
    case "hour":
      return {
        type: "category",
        data: axis.hours.map(String),
        axisLabel: { formatter: (value: string) => hourLabel(Number(value)), hideOverlap: true },
      };
  }
}

/**
 * Resolves to the x-axis option that `axisOption` returns. An instant axis is an ECharts time axis
 * with a label at each tick that `instantTicks` returns. A night or hour axis is a category axis.
 */
export type TimeAxisOption =
  | {
      type: "time";
      min: number;
      max: number;
      axisLabel: {
        customValues: number[];
        formatter: (value: number) => string;
        hideOverlap: boolean;
      };
    }
  | {
      type: "category";
      data: string[];
      axisLabel: { formatter: (value: string) => string; hideOverlap: boolean };
    };

/**
 * Returns the tooltip's title for the point at `value` on `axis`: the time in `zone` as
 * `instantTitle` formats it, the night's two dates, the first and last nights of a week or month, or
 * the hour.
 */
export function axisTitle(axis: TimeAxis, value: string | number, zone: string): string {
  switch (axis.kind) {
    case "instant":
      return instantTitle(axis, Number(value), zone);
    case "night": {
      const start = Temporal.PlainDate.from(String(value));

      return axis.step === SummaryStep.Night
        ? nightLabel(start)
        : formatDateRange(start, lastNight(start, axis.step), { month: "short", day: "numeric" });
    }

    case "hour":
      return hourLabel(Number(value));
  }
}
