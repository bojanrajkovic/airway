import { SummaryStep } from "@airway/contract/api/summary";
import {
  formatCell,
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
// A `date` axis has a tick on every nth date, with n from `DATE_STRIDES`. When every n in
// `DATE_STRIDES` produces too many ticks, the axis has a tick on the first day of every nth month,
// with n from `MONTH_STRIDES`.
const DATE_STRIDES = [1, 2, 3, 4, 7, 14, 28];
const MONTH_STRIDES = [1, 2, 3, 6, 12];
const MONTHS_PER_YEAR = 12;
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
 *
 * A `wall` axis and a `date` axis ignore the home zone. A `wall` axis runs from one date and wall
 * time to another, and a `date` axis from one date to another. Each axis places a value at the
 * value's date and wall time, so a wall time that the home zone's clocks skip has its own position, and every
 * day on a `date` axis has the same width.
 */
export type TimeAxis =
  | { kind: "instant"; from: Temporal.Instant; to: Temporal.Instant; markers?: Marker[] }
  | { kind: "wall"; from: Temporal.PlainDateTime; to: Temporal.PlainDateTime }
  | { kind: "date"; from: Temporal.PlainDate; to: Temporal.PlainDate }
  | { kind: "night"; step: SummaryStep; buckets: Temporal.PlainDate[]; markers?: Marker[] }
  | { kind: "hour"; hours: number[] };

/**
 * Resolves to an axis that places each point by its time. Each point on the axis is `[x, y]`,
 * with x in epoch milliseconds. A `night` or `hour` axis has one category for each point instead.
 */
export type TimeScaleAxis = Extract<TimeAxis, { kind: "instant" | "wall" | "date" }>;

/** Returns whether `axis` places each point by its time. */
export const isTimeScale = (axis: TimeAxis): axis is TimeScaleAxis =>
  axis.kind === "instant" || axis.kind === "wall" || axis.kind === "date";

// A `wall` or `date` axis reads its values as UTC, which has no clock changes.
const UTC = "UTC";

/**
 * Returns the x of `value` on a `wall` or `date` axis. The x is the value's epoch milliseconds
 * when read as UTC. A date's x is its midnight in UTC.
 */
export const zonelessX = (value: Temporal.PlainDate | Temporal.PlainDateTime): number =>
  value.toZonedDateTime(UTC).epochMilliseconds;

/** Returns the date and wall time at `x` on a `wall` or `date` axis. */
const wallAt = (x: number): Temporal.PlainDateTime =>
  Temporal.Instant.fromEpochMilliseconds(x).toZonedDateTimeISO(UTC).toPlainDateTime();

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
 * midnight, counting from the first. It uses the smallest n in `DAY_STRIDES` that produces at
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
 * Returns up to `maxTicks` dates from `from` to `to` for a `date` axis. It returns every nth date,
 * counting from `from`, with the smallest n in `DATE_STRIDES` that produces at most `maxTicks`
 * ticks. When every n in `DATE_STRIDES` produces more, it returns the first day of every nth
 * month, with the smallest n in `MONTH_STRIDES` that produces at most `maxTicks` ticks. When every
 * n in `MONTH_STRIDES` produces more too, n is the smallest multiple of 12 that produces at most
 * `maxTicks` ticks.
 */
function dateTicks(
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
  maxTicks: number,
): Temporal.PlainDate[] {
  const { days } = from.until(to);
  const stride = DATE_STRIDES.find((every) => Math.floor(days / every) < maxTicks);

  if (stride !== undefined) {
    return Array.from({ length: Math.floor(days / stride) + 1 }, (_, index) =>
      from.add({ days: index * stride }),
    );
  }

  const first = from.day === 1 ? from : from.add({ months: 1 }).with({ day: 1 });
  const { months } = first.until(to, { largestUnit: "months" });
  const every =
    MONTH_STRIDES.find((step) => Math.floor(months / step) < maxTicks) ??
    Math.ceil((months + 1) / maxTicks / MONTHS_PER_YEAR) * MONTHS_PER_YEAR;

  return Array.from({ length: Math.floor(months / every) + 1 }, (_, index) =>
    first.add({ months: index * every }),
  );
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
 *
 * A `wall` axis has the ticks and labels of an instant axis in UTC. UTC has no clock changes, so
 * the labels never include a zone's abbreviation. A `date` axis has a tick on each date that
 * `dateTicks` returns, and each label is the date, such as `Nov 24`.
 */
export function axisOption(axis: TimeAxis, zone: string, maxTicks: number): TimeAxisOption {
  switch (axis.kind) {
    case "instant":
      return instantOption(axis, zone, maxTicks);
    case "wall":
      return instantOption(
        {
          from: Temporal.Instant.fromEpochMilliseconds(zonelessX(axis.from)),
          to: Temporal.Instant.fromEpochMilliseconds(zonelessX(axis.to)),
        },
        UTC,
        maxTicks,
      );

    case "date":
      return {
        type: "time",
        min: zonelessX(axis.from),
        max: zonelessX(axis.to),
        axisLabel: {
          customValues: dateTicks(axis.from, axis.to, maxTicks).map(zonelessX),
          formatter: (value) => shortNightLabel(wallAt(value).toPlainDate()),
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
 * Returns the ECharts time axis that covers `range`, with a tick at each instant that
 * `instantTicks` returns for `zone` and a label from `instantLabel`.
 */
function instantOption(range: InstantRange, zone: string, maxTicks: number): TimeAxisOption {
  return {
    type: "time",
    min: range.from.epochMilliseconds,
    max: range.to.epochMilliseconds,
    axisLabel: {
      customValues: instantTicks(range.from, range.to, zone, maxTicks).map(
        (tick) => tick.epochMilliseconds,
      ),
      formatter: (value) => instantLabel(range, value, zone),
      hideOverlap: true,
    },
  };
}

/**
 * Resolves to the x-axis option that `axisOption` returns. An instant, wall, or date axis is an
 * ECharts time axis with a label at each of its ticks. A night or hour axis is a category axis.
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
 * the hour. On a `wall` axis, the title is the date and wall time as `formatCell` formats them for
 * a table cell, such as `Mar 8, 2:30 AM`. On a `date` axis, it's the date, in the same format as the
 * labels.
 */
export function axisTitle(axis: TimeAxis, value: string | number, zone: string): string {
  switch (axis.kind) {
    case "instant":
      return instantTitle(axis, Number(value), zone);
    case "wall":
      return formatCell(wallAt(Number(value)), undefined, UTC);
    case "date":
      return shortNightLabel(wallAt(Number(value)).toPlainDate());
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
