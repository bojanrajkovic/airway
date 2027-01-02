import type { SummaryRange } from "@airway/contract/api/summary";
import type { Cell } from "@airway/contract/api/query";
import { pluralize } from "@airway/contract/pluralize";
import type { ColumnUnit } from "@airway/contract/registry/units";

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

// The functions in this file format text for the browser's locale, `navigator.language`. The
// examples in the functions' comments show US English.

const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * Returns the `Intl.DateTimeFormat` for `locale` and `options`. It builds each formatter once and
 * reuses it. Building a formatter takes much longer than formatting with it, and a chart formats
 * several clock times on every frame of a zoom or pan.
 */
function getDateTimeFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale} ${JSON.stringify(options)}`;
  const formatter = formatters.get(key) ?? new Intl.DateTimeFormat(locale, options);

  formatters.set(key, formatter);

  return formatter;
}

/** Returns the abbreviation that `locale` uses for `zone` at `instant`, such as `EST`. */
function getZoneName(instant: Temporal.Instant, zone: string, locale: string): string {
  return (
    getDateTimeFormat(locale, { timeZone: zone, timeZoneName: "short" })
      .formatToParts(instant.epochMilliseconds)
      .find((part) => part.type === "timeZoneName")?.value ?? zone
  );
}

/** Returns the abbreviation of `zone` at `instant`, such as `EST`, `BST`, or `GMT+9`. */
export function getZoneAbbreviation(instant: Temporal.Instant, zone: string): string {
  const usName = getZoneName(instant, zone, "en-US");

  // The lookup uses US English and then British English in every browser, because together they
  // have the most abbreviations. US English has abbreviations only for American zones and writes other zones as
  // an offset, such as GMT+1. British English also has abbreviations for European zones, such as
  // BST and CET.
  return usName.startsWith("GMT+") || usName.startsWith("GMT-")
    ? getZoneName(instant, zone, "en-GB")
    : usName;
}

/**
 * Formats the wall time of `instant` in `zone` for the locale. The `short` style writes hours and
 * minutes, such as `7:42 AM`, and the `medium` style adds seconds, such as `7:42:10 AM`.
 */
function formatClockTime(
  instant: Temporal.Instant,
  zone: string,
  timeStyle: "short" | "medium",
): string {
  return getDateTimeFormat(navigator.language, { timeZone: zone, timeStyle }).format(
    instant.epochMilliseconds,
  );
}

/**
 * Returns the wall time of `instant` in `zone`, formatted for the locale: `7:42 AM` in US English
 * and `07:42` in British English.
 */
export function formatTime(instant: Temporal.Instant, zone: string): string {
  return formatClockTime(instant, zone, "short");
}

/**
 * Returns `time` formatted for the locale, such as `2:00 AM`. The text includes seconds when
 * `time.second` isn't 0, as in `2:00:30 AM`.
 */
export function formatWallTime(time: Temporal.PlainTime): string {
  return time.toLocaleString(navigator.language, {
    timeStyle: time.second === 0 ? "short" : "medium",
  });
}

/**
 * Returns the wall time of `instant` in `zone` with the zone's abbreviation, such as
 * `7:42 AM EST`. On a fall-back night, it formats the repeated 1:30 as `1:30 AM EDT` and then
 * `1:30 AM EST`. A zone with no abbreviation shows its offset, such as `GMT+9`.
 */
export function formatInstant(instant: Temporal.Instant, zone: string): string {
  return `${formatTime(instant, zone)} ${getZoneAbbreviation(instant, zone)}`;
}

/**
 * Returns the wall time of `instant` in `zone`, with seconds and the zone's abbreviation, such as
 * `3:15:30 AM EST`. When `hundredths` is true, the seconds have two decimals, as in
 * `3:15:30.48 AM EST`.
 */
export function formatSeconds(
  instant: Temporal.Instant,
  zone: string,
  hundredths: boolean,
): string {
  const time = getDateTimeFormat(navigator.language, {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    ...(hundredths && { fractionalSecondDigits: 2 }),
  }).format(instant.epochMilliseconds);

  return `${time} ${getZoneAbbreviation(instant, zone)}`;
}

/**
 * Returns the wall times of `start` and `end` in `zone`, with seconds, such as
 * `3:13:30 AM – 3:14:10 AM EST`. When the abbreviation changes between `start` and `end`, as it
 * does across a clock change, the range includes an abbreviation after each time, such as
 * `1:30:00 AM EDT – 1:10:00 AM EST`.
 */
export function formatTimeRange(
  start: Temporal.Instant,
  end: Temporal.Instant,
  zone: string,
): string {
  const formatClock = (instant: Temporal.Instant): string =>
    formatClockTime(instant, zone, "medium");
  const startName = getZoneAbbreviation(start, zone);
  const endName = getZoneAbbreviation(end, zone);

  return startName === endName
    ? `${formatClock(start)} – ${formatClock(end)} ${endName}`
    : `${formatClock(start)} ${startName} – ${formatClock(end)} ${endName}`;
}

/**
 * Returns a label with both dates of the night that starts on `night`, such as
 * `Tue, Nov 24 → Wed, Nov 25`. When `year` is true, each date has its year, as in
 * `Thu, Dec 31, 2026 → Fri, Jan 1, 2027`.
 */
export function formatNightLabel(night: Temporal.PlainDate, year = false): string {
  return `${formatDayLabel(night, year)} → ${formatDayLabel(night.add({ days: 1 }), year)}`;
}

/**
 * Returns the day and clock time of `instant` in `zone`, with seconds and the zone's abbreviation,
 * such as `Mon, Sep 14, 10:00:00 PM EDT`. When `year` is true, it adds the year, as in
 * `Mon, Sep 14, 2026, 10:00:00 PM EDT`.
 */
export function formatDayTime(instant: Temporal.Instant, zone: string, year = false): string {
  // `timeStyle` selects the locale's standard time format. Intl can't combine it with the weekday,
  // month, and day fields, so two calls format the day and the time.
  return `${formatDayLabel(instant.toZonedDateTimeISO(zone).toPlainDate(), year)}, ${formatClockTime(instant, zone, "medium")} ${getZoneAbbreviation(instant, zone)}`;
}

/**
 * Returns the time from `instant` to `now` as text, such as `5 minutes ago`, `yesterday`, or
 * `2 months ago`. When `instant` is 24 hours or more before `now`, it counts calendar days in
 * `zone`, so `yesterday` always means the previous calendar day. If `instant` is after `now`, it
 * returns the text "now", because the browser's clock can be behind the server's.
 */
export function formatTimeAgo(
  instant: Temporal.Instant,
  now: Temporal.Instant,
  zone: string,
): string {
  const format = (value: number, unit: Intl.RelativeTimeFormatUnit): string =>
    new Intl.RelativeTimeFormat(navigator.language, {
      // `auto` formats 1 day ago as `yesterday`. Months use `always`, because `auto` formats
      // 1 month ago as `last month`, and a date 1 month and 20 days ago can be two calendar
      // months back.
      numeric: unit === "day" || unit === "second" ? "auto" : "always",
    }).format(-value, unit);
  const { hours, minutes } = instant.until(now, { largestUnit: "hour" });

  if (hours < HOURS_PER_DAY) {
    if (hours > 0) {
      return format(hours, "hour");
    }

    return minutes > 0 ? format(minutes, "minute") : format(0, "second");
  }

  const dateIn = (at: Temporal.Instant): Temporal.PlainDate =>
    at.toZonedDateTimeISO(zone).toPlainDate();
  const { years, months, days } = dateIn(instant).until(dateIn(now), { largestUnit: "year" });

  if (years > 0) {
    return format(years, "year");
  }

  return months > 0 ? format(months, "month") : format(days, "day");
}

/**
 * Returns the weekday, month, and day of `date`, such as `Tue, Nov 24`. When `year` is true, it
 * adds the year, as in `Tue, Nov 24, 2026`.
 */
export function formatDayLabel(date: Temporal.PlainDate, year = false): string {
  return date.toLocaleString(navigator.language, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(year && { year: "numeric" }),
  });
}

/** Returns `date` as text such as `Dec 2`, or `Dec 2, 2026` when `year` is true. */
export const formatDateLabel = (date: Temporal.PlainDate, year: boolean): string =>
  date.toLocaleString(navigator.language, {
    month: "short",
    day: "numeric",
    ...(year && { year: "numeric" }),
  });

/** Returns the year of `date` as text, such as `2026`. */
export const formatYearLabel = (date: Temporal.PlainDate): string =>
  date.toLocaleString(navigator.language, { year: "numeric" });

/**
 * Returns the short label of the night that starts on `night`, such as `Nov 24`. Chart axes use
 * it because the two dates that `formatNightLabel` returns are too wide for an axis label.
 */
export function formatShortNightLabel(night: Temporal.PlainDate): string {
  return formatDateLabel(night, false);
}

/** Resolves to the parts of a date that `formatDateRange` writes. */
export type DateFields = Pick<Intl.DateTimeFormatOptions, "year" | "month" | "day">;

/**
 * Returns the range from `from` to `to` as text, such as `Sep 3 – Dec 1, 2026`. A part that both
 * dates share appears once, as in `Dec 1 – 7, 2026`, and the text is one date when `from` equals
 * `to`. `fields` sets which parts of each date appear.
 */
export function formatDateRange(
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
  fields: DateFields = { month: "short", day: "numeric", year: "numeric" },
): string {
  // The formatter and both dates use UTC, so the browser's time zone can't shift a date to another
  // day.
  const toUtc = (date: Temporal.PlainDate): number => date.toZonedDateTime("UTC").epochMilliseconds;

  return getDateTimeFormat(navigator.language, { ...fields, timeZone: "UTC" }).formatRange(
    toUtc(from),
    toUtc(to),
  );
}

/** Returns `seconds` as hours and minutes, rounded to the nearest minute, such as `7h 42m`. */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / SECONDS_PER_MINUTE);

  return new Intl.DurationFormat(navigator.language, {
    style: "narrow",
    hoursDisplay: "always",
    minutesDisplay: "always",
  }).format({
    hours: Math.floor(minutes / MINUTES_PER_HOUR),
    minutes: minutes % MINUTES_PER_HOUR,
  });
}

/**
 * Returns `value` rounded to `decimals` places, with the locale's separators, such as `1,204.5`.
 * Returns `0`, not `-0`, for a negative value that rounds to zero.
 */
export function formatNumber(value: number, decimals: number): string {
  return new Intl.NumberFormat(navigator.language, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    signDisplay: "negative",
  }).format(value);
}

/**
 * Returns `value` rounded to the unit's decimals, followed by the unit, such as `4.2 min`. Returns an
 * en dash for a null value.
 */
export function formatMeasure(value: number | null, unit: ColumnUnit): string {
  return value === null ? "–" : `${formatNumber(value, unit.decimals)} ${unit.unit}`;
}

/** Returns a count followed by its noun, such as `1 night` or `1,204 rows`. */
export const formatCount = (count: number, noun: string): string =>
  `${formatNumber(count, 0)} ${pluralize(count, noun)}`;

/**
 * Returns the caption for a range and its number of buckets, such as
 * `Sep 3 – Dec 1, 2026 · 14 weeks`. `formatDateRange` writes the dates, so a range across two
 * years includes both years, and a range of one night shows one date.
 */
export function formatRangeLabel({ step, from, to }: SummaryRange, buckets: number): string {
  return `${formatDateRange(from, to)} · ${formatCount(buckets, step)}`;
}

/**
 * Resolves to the format of the dates and times in one column. When `seconds` is true,
 * `formatCell` writes every time with its seconds. When `year` is true, it writes every date with
 * its year.
 */
type TimeFormat = { seconds: boolean; year: boolean };

const NO_SECONDS_OR_YEAR: TimeFormat = { seconds: false, year: false };
const MILLISECONDS_PER_SECOND = 1000;

/** Returns whether the time in `cell` has a second other than 0. */
function hasSeconds(cell: Cell): boolean {
  if (cell instanceof Temporal.Instant) {
    // shortcut: `hasSeconds` reads the second from the epoch time, and that second is correct only
    // when the home zone's offset is a whole number of minutes. If a result has instants from
    // before the zone adopted a whole-minute offset, convert each instant to the zone and read its
    // second there.
    return Math.floor(cell.epochMilliseconds / MILLISECONDS_PER_SECOND) % SECONDS_PER_MINUTE !== 0;
  }

  return (
    (cell instanceof Temporal.PlainDateTime || cell instanceof Temporal.PlainTime) &&
    cell.second !== 0
  );
}

/** Returns the calendar year in `zone` of the instant at `epochMilliseconds`. */
const yearIn = (epochMilliseconds: number, zone: string): number =>
  Temporal.Instant.fromEpochMilliseconds(epochMilliseconds).toZonedDateTimeISO(zone).year;

/**
 * Returns the format of the column that contains `cells`. A column uses one format, so its cells
 * line up. `seconds` is true when a time in the column has a second other than 0. `year` is true
 * when the column's dates fall in more than one calendar year. `getTimeFormat` reads an instant's
 * year in `zone`.
 */
export function getTimeFormat(cells: Cell[], zone: string): TimeFormat {
  const instants = cells.flatMap((cell) =>
    cell instanceof Temporal.Instant ? [cell.epochMilliseconds] : [],
  );
  const years = cells.flatMap((cell) =>
    cell instanceof Temporal.PlainDate || cell instanceof Temporal.PlainDateTime ? [cell.year] : [],
  );
  // A later instant is never in an earlier year, so the column's first and last years are the
  // years of its earliest and latest instants. `getTimeFormat` converts only those two instants to
  // `zone`, because converting every instant in a long column is slow.
  const ends =
    instants.length === 0
      ? []
      : [instants.reduce((a, b) => Math.min(a, b)), instants.reduce((a, b) => Math.max(a, b))].map(
          (instant) => yearIn(instant, zone),
        );

  return {
    seconds: cells.some(hasSeconds),
    year: new Set([...years, ...ends]).size > 1,
  };
}

/**
 * Returns one value of a query result as text. A number rounds to its unit's decimals. A number
 * without a unit, such as a count, rounds to a whole number. An instant shows its date and time in `zone`,
 * such as `Dec 2, 5:14 AM EST`, and a date shows as `Dec 2`. A date and time without a zone shows
 * as written, such as `Dec 2, 5:14 AM`, and a time of day as `5:14 AM`. A null value is an en dash.
 *
 * `format` is the format that `getTimeFormat` returns for the value's column. When `format.seconds`
 * is true, a time shows its seconds, such as `5:14:00 AM`. When `format.seconds` is false, an
 * instant shows hours and minutes only, and a time without a zone shows its seconds only when it
 * has a second other than 0. When `format.year` is true, a date shows its year, such as
 * `Dec 2, 2026`.
 */
export function formatCell(
  cell: Cell,
  unit: ColumnUnit | undefined,
  zone: string,
  format: TimeFormat = NO_SECONDS_OR_YEAR,
): string {
  const formatWallClock = (time: Temporal.PlainTime): string =>
    format.seconds
      ? time.toLocaleString(navigator.language, { timeStyle: "medium" })
      : formatWallTime(time);

  if (cell === null) {
    return "–";
  }

  if (typeof cell === "number") {
    return formatNumber(cell, unit?.decimals ?? 0);
  }

  if (cell instanceof Temporal.Instant) {
    const date = cell.toZonedDateTimeISO(zone).toPlainDate();
    const time = formatClockTime(cell, zone, format.seconds ? "medium" : "short");

    return `${formatDateLabel(date, format.year)}, ${time} ${getZoneAbbreviation(cell, zone)}`;
  }

  if (cell instanceof Temporal.PlainDate) {
    return formatDateLabel(cell, format.year);
  }

  if (cell instanceof Temporal.PlainDateTime) {
    return `${formatDateLabel(cell.toPlainDate(), format.year)}, ${formatWallClock(cell.toPlainTime())}`;
  }

  if (cell instanceof Temporal.PlainTime) {
    return formatWallClock(cell);
  }

  return String(cell);
}
