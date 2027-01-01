import { SummaryStep } from "@airway/contract/api/summary";
import {
  formatDateLabel,
  formatCell,
  formatDateRange,
  formatInstant,
  formatTime,
  formatWallTime,
  formatNightLabel,
  formatShortNightLabel,
  formatYearLabel,
} from "../lib/format.ts";
import type { Marker } from "./markers.ts";

const MINUTES_PER_DAY = 1440;
// Each step divides an hour or a day evenly, so its ticks fall on round wall-clock times.
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720];
// When every step in `TICK_STEPS` produces more than `maxTicks` ticks, `pickInstantTicks` returns
// every nth midnight, with n from this list. When n is a multiple of seven, every tick falls on the
// same weekday.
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
const MS_PER_MINUTE = 60_000;
const NS_PER_MS = 1_000_000;

/**
 * Resolves to a chart's time axis. An `instant` axis runs from `from` to `to`. A `night` axis has
 * one category for each bucket of the summary step, and `buckets` lists each bucket's first night
 * in order. `markers` lists the settings changes and notes that `Chart` marks. On a `night` axis,
 * `Chart` marks each one on the bucket that contains its night. On an `instant`, `wall`, or `date`
 * axis, `Chart` marks each marker on the first point that has data in the marker's night. A `date` axis whose points are weeks or months has a `step`. `Chart` marks each marker on the point of the week or month that contains the marker's night.
 * An `hour` axis has one category for each hour of the night, such as 21 or 3, in order. Its
 * `buckets` lists the first night of each heatmap row, in order. Its `step` says whether a row is a
 * night, a week, or a month.
 *
 * A `wall` axis and a `date` axis ignore the home zone. A `wall` axis runs from one date and wall
 * time to another, and a `date` axis from one date to another. Each axis places a value at the
 * value's date and wall time, so a wall time that the home zone's clocks skip has its own position, and every
 * day on a `date` axis has the same width.
 */
export type TimeAxis =
  | { kind: "instant"; from: Temporal.Instant; to: Temporal.Instant; markers?: Marker[] }
  | { kind: "wall"; from: Temporal.PlainDateTime; to: Temporal.PlainDateTime; markers?: Marker[] }
  | {
      kind: "date";
      from: Temporal.PlainDate;
      to: Temporal.PlainDate;
      step?: SummaryStep;
      markers?: Marker[];
    }
  | { kind: "night"; step: SummaryStep; buckets: Temporal.PlainDate[]; markers?: Marker[] }
  | { kind: "hour"; hours: number[]; step: SummaryStep; buckets: Temporal.PlainDate[] };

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
export const toZonelessX = (value: Temporal.PlainDate | Temporal.PlainDateTime): number =>
  value.toZonedDateTime(UTC).epochMilliseconds;

/** Returns the date and wall time at `x` on a `wall` or `date` axis. */
const wallAt = (x: number): Temporal.PlainDateTime =>
  Temporal.Instant.fromEpochMilliseconds(x).toZonedDateTimeISO(UTC).toPlainDateTime();

/** Returns the date in `zone` of the instant at `x`, which is in epoch milliseconds. */
const dateAt = (x: number, zone: string): Temporal.PlainDate =>
  Temporal.Instant.fromEpochMilliseconds(x).toZonedDateTimeISO(zone).toPlainDate();

/**
 * Returns whether the range from `from` to `to`, each in epoch milliseconds, covers more than one
 * calendar year in `zone`. A date without its year is ambiguous on an axis with that range.
 */
const spansYears = (from: number, to: number, zone: string): boolean =>
  dateAt(from, zone).year !== dateAt(to, zone).year;

/**
 * Returns the instants from `from` to `to` whose wall time in `zone` is a multiple of `step`
 * minutes. The result includes both instants of a wall time that repeats when clocks fall back,
 * and it omits a wall time that the clocks skip.
 */
function listTicksEvery(
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
  step: number,
): Temporal.Instant[] {
  const ticks: Temporal.Instant[] = [];
  const stepMs = step * MS_PER_MINUTE;
  const last = to.epochMilliseconds;

  let start: Temporal.ZonedDateTime | null = from.toZonedDateTimeISO(zone);

  // Each pass adds the ticks in the stretch from `start` to the zone's next clock change. The
  // zone's UTC offset is constant in that stretch, so its ticks are `step` minutes apart. `wall` is
  // a tick's epoch milliseconds plus the offset, which counts wall-clock milliseconds from a
  // midnight. Every step divides a day, so each multiple of `stepMs` is a multiple of `step`
  // minutes past midnight.
  while (start !== null && start.epochMilliseconds <= last) {
    const next: Temporal.ZonedDateTime | null = start.getTimeZoneTransition("next");
    const end = Math.min(last + 1, next?.epochMilliseconds ?? Infinity);
    const offset = start.offsetNanoseconds / NS_PER_MS;
    const firstWall = Math.ceil((start.epochMilliseconds + offset) / stepMs) * stepMs;

    for (let wall = firstWall; wall - offset < end; wall += stepMs) {
      ticks.push(Temporal.Instant.fromEpochMilliseconds(wall - offset));
    }

    start = next;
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
export function pickInstantTicks(
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
  maxTicks: number,
): Temporal.Instant[] {
  const minutes = from.until(to).total("minutes");

  for (const step of TICK_STEPS) {
    if (minutes / step <= maxTicks) {
      const ticks = listTicksEvery(from, to, zone, step);

      if (ticks.length <= maxTicks) {
        return ticks;
      }
    }
  }

  const midnights = listTicksEvery(from, to, zone, MINUTES_PER_DAY);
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
function pickDateTicks(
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

/** Returns the instants between `from` and `to` when clocks in `zone` change, earliest first. */
export function findClockChanges(
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
): Temporal.Instant[] {
  const changes: Temporal.Instant[] = [];

  for (
    let next = from.toZonedDateTimeISO(zone).getTimeZoneTransition("next");
    next !== null && Temporal.Instant.compare(next.toInstant(), to) <= 0;
    next = next.getTimeZoneTransition("next")
  ) {
    changes.push(next.toInstant());
  }

  return changes;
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
function formatInstantTime(axis: InstantRange, instant: Temporal.Instant, zone: string): string {
  return hasClockChange(axis.from, axis.to, zone)
    ? formatInstant(instant, zone)
    : formatTime(instant, zone);
}

/**
 * Returns the label for the tick at `epochMilliseconds` on an instant axis. On an axis that covers
 * more than one night, a tick at midnight shows its date, such as `Nov 24`. Any other tick shows
 * its time, as `formatInstantTime` formats it.
 */
function formatInstantLabel(axis: InstantRange, epochMilliseconds: number, zone: string): string {
  const instant = Temporal.Instant.fromEpochMilliseconds(epochMilliseconds);
  const wall = instant.toZonedDateTimeISO(zone);

  return spansNights(axis) && wall.toPlainTime().equals(MIDNIGHT)
    ? formatShortNightLabel(wall.toPlainDate())
    : formatInstantTime(axis, instant, zone);
}

/**
 * Returns the tooltip's title for the instant at `epochMilliseconds` on an instant axis. The title
 * is the instant's time, as `formatInstantTime` formats it. On an axis that covers more than one
 * night, the title starts with the date, such as `Nov 24, 3:00 AM`. On an axis that covers more
 * than one calendar year in `zone`, the title starts with the date and its year, as in
 * `Nov 24, 2026, 3:00 AM`.
 */
function formatInstantTitle(axis: InstantRange, epochMilliseconds: number, zone: string): string {
  const instant = Temporal.Instant.fromEpochMilliseconds(epochMilliseconds);
  const time = formatInstantTime(axis, instant, zone);
  const year = spansYears(axis.from.epochMilliseconds, axis.to.epochMilliseconds, zone);

  return year || spansNights(axis)
    ? `${formatDateLabel(dateAt(epochMilliseconds, zone), year)}, ${time}`
    : time;
}

/**
 * Returns the label for an hour of the night, formatted for the locale. In US English, the label
 * for 3 is `3:00 AM`.
 */
export const formatHourLabel = (hour: number): string =>
  formatWallTime(new Temporal.PlainTime(hour));

/** Returns the last night of the bucket that starts on `start`. */
export function getLastNight(start: Temporal.PlainDate, step: SummaryStep): Temporal.PlainDate {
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
 * Returns the last date in the tooltip title of the bucket that starts on `start`. A night's title
 * ends with the date after the night, and a week's or a month's title ends with its last night.
 */
const getTitleEnd = (start: Temporal.PlainDate, step: SummaryStep): Temporal.PlainDate =>
  step === SummaryStep.Night ? start.add({ days: 1 }) : getLastNight(start, step);

/**
 * Returns the ECharts option for `axis`. The option labels an instant with its time in `zone`, such
 * as `3:00 AM`, and adds the zone's abbreviation when clocks change within the range. On an instant
 * axis that covers more than one night, it labels a tick at midnight with its date. It labels a night with
 * `formatShortNightLabel`, such as `Nov 24`, and an hour with `formatHourLabel`.
 *
 * A `wall` axis has the ticks and labels of an instant axis in UTC. UTC has no clock changes, so
 * the labels never include a zone's abbreviation. A `date` axis has a tick on each date that
 * `pickDateTicks` returns, and each label is the date, such as `Nov 24`.
 *
 * On an instant, wall, or date axis that covers more than one calendar year, `buildTimeOption` adds
 * a second line with the year to the first label and to the first label of each later year.
 */
export function buildAxisOption(axis: TimeAxis, zone: string, maxTicks: number): TimeAxisOption {
  switch (axis.kind) {
    case "instant":
      return buildInstantOption(axis, zone, maxTicks);
    case "wall":
      return buildInstantOption(
        {
          from: Temporal.Instant.fromEpochMilliseconds(toZonelessX(axis.from)),
          to: Temporal.Instant.fromEpochMilliseconds(toZonelessX(axis.to)),
        },
        UTC,
        maxTicks,
      );

    case "date":
      return buildTimeOption(
        { min: toZonelessX(axis.from), max: toZonelessX(axis.to) },
        pickDateTicks(axis.from, axis.to, maxTicks).map(toZonelessX),
        UTC,
        (x) => formatShortNightLabel(dateAt(x, UTC)),
      );

    case "night":
      return {
        type: "category",
        data: axis.buckets.map((night) => night.toString()),
        axisLabel: {
          formatter: (value: string) => formatShortNightLabel(Temporal.PlainDate.from(value)),
          hideOverlap: true,
        },
      };
    case "hour":
      return {
        type: "category",
        data: axis.hours.map(String),
        // Labels every third hour, so the labels fit a phone's width without overlapping.
        axisLabel: {
          formatter: (value: string) => formatHourLabel(Number(value)),
          interval: 2,
          hideOverlap: true,
        },
      };
  }
}

/**
 * Returns the ECharts time axis that covers `range`, with a tick at each instant that
 * `pickInstantTicks` returns for `zone` and a label from `formatInstantLabel`.
 */
export function buildInstantOption(
  range: InstantRange,
  zone: string,
  maxTicks: number,
): TimeScaleOption {
  return buildTimeOption(
    { min: range.from.epochMilliseconds, max: range.to.epochMilliseconds },
    pickInstantTicks(range.from, range.to, zone, maxTicks).map((tick) => tick.epochMilliseconds),
    zone,
    (x) => formatInstantLabel(range, x, zone),
  );
}

/**
 * Returns the ECharts time axis from `min` to `max`, with a tick at each x in `ticks` and a label
 * from `formatLabel`. Every x is in epoch milliseconds.
 *
 * When the axis covers more than one calendar year in `zone`, the first tick has its year on a
 * second line under its label, such as `Nov 24` over `2026`. The first tick of each later year has
 * its year too.
 */
function buildTimeOption(
  { min, max }: { min: number; max: number },
  ticks: number[],
  zone: string,
  formatLabel: (x: number) => string,
): TimeScaleOption {
  const years = new Map(
    spansYears(min, max, zone)
      ? ticks
          .map((tick) => ({ tick, date: dateAt(tick, zone) }))
          .filter(({ date }, index, all) => date.year !== all[index - 1]?.date.year)
          .map(({ tick, date }) => [tick, formatYearLabel(date)] as const)
      : [],
  );

  return {
    type: "time",
    min,
    max,
    axisLabel: {
      customValues: ticks,
      formatter: (x) => {
        const year = years.get(x);

        return year === undefined ? formatLabel(x) : `${formatLabel(x)}\n${year}`;
      },
      hideOverlap: true,
    },
  };
}

/**
 * Resolves to the x-axis option that `buildAxisOption` returns. An instant, wall, or date axis is
 * an ECharts time axis with a label at each of its ticks. A night or hour axis is a category axis.
 */
type TimeAxisOption =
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
      axisLabel: { formatter: (value: string) => string; hideOverlap: boolean; interval?: number };
    };

/**
 * Resolves to the option that `buildAxisOption` returns for an instant, wall, or date axis, which
 * is an ECharts time axis.
 */
type TimeScaleOption = Extract<TimeAxisOption, { type: "time" }>;

/**
 * Returns the x of each line that `Chart` draws at a clock change on `axis`. `option` is the
 * option that `buildAxisOption` returns for `axis`. Only an instant axis has these lines, and only
 * when one of its ticks is at a time other than midnight. When every tick is at midnight, the axis
 * covers days, so the hour that clocks skip or repeat is too narrow to see.
 */
export function findClockChangeLines(
  axis: TimeAxis,
  option: TimeAxisOption,
  zone: string,
): number[] {
  if (axis.kind !== "instant" || option.type !== "time") {
    return [];
  }

  const timesOfDay = option.axisLabel.customValues.some(
    (x) =>
      !Temporal.Instant.fromEpochMilliseconds(x)
        .toZonedDateTimeISO(zone)
        .toPlainTime()
        .equals(MIDNIGHT),
  );

  return timesOfDay
    ? findClockChanges(axis.from, axis.to, zone).map((change) => change.epochMilliseconds)
    : [];
}

/**
 * Returns the tooltip's title for the point at `value` on `axis`: the time in `zone` as
 * `formatInstantTitle` formats it, the night's two dates, the first and last nights of a week or
 * month, or the hour. On a `wall` axis, the title is the date and wall time as `formatCell` formats
 * them for a table cell, such as `Mar 8, 2:30 AM`. On a `date` axis, it's the date, such as
 * `Nov 24`.
 *
 * On an axis that covers more than one calendar year, every date in the title has its year, as in
 * `Mar 8, 2026, 2:30 AM`. A `night` axis covers more than one calendar year when the first date
 * in its first bucket's title and the last date in its last bucket's title are in different years.
 */
export function formatAxisTitle(axis: TimeAxis, value: string | number, zone: string): string {
  switch (axis.kind) {
    case "instant":
      return formatInstantTitle(axis, Number(value), zone);
    case "wall":
      return formatCell(wallAt(Number(value)), undefined, UTC, {
        seconds: false,
        year: axis.from.year !== axis.to.year,
      });

    case "date":
      return formatDateLabel(dateAt(Number(value), UTC), axis.from.year !== axis.to.year);
    case "night": {
      const start = Temporal.PlainDate.from(String(value));
      const first = axis.buckets.at(0);
      const last = axis.buckets.at(-1);
      const year =
        first !== undefined &&
        last !== undefined &&
        first.year !== getTitleEnd(last, axis.step).year;

      return axis.step === SummaryStep.Night
        ? formatNightLabel(start, year)
        : formatDateRange(start, getLastNight(start, axis.step), {
            month: "short",
            day: "numeric",
            ...(year && { year: "numeric" }),
          });
    }

    case "hour":
      return formatHourLabel(Number(value));
  }
}
