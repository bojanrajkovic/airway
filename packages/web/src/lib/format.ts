import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import type { Cell } from "@airway/contract/api/query";
import type { ColumnUnit } from "@airway/contract/registry/units";

const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

// The functions in this file format text for the browser's locale, `navigator.language`, which
// React Aria's date and time fields also read. The examples in the functions' comments show US
// English.

/** Returns the abbreviation that `locale` uses for `zone` at `instant`, such as `EST`. */
function zoneName(instant: Temporal.Instant, zone: string, locale: string): string {
  return (
    new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "short" })
      .formatToParts(instant.epochMilliseconds)
      .find((part) => part.type === "timeZoneName")?.value ?? zone
  );
}

/** Returns the abbreviation of `zone` at `instant`, such as `EST`, `BST`, or `GMT+9`. */
export function zoneAbbreviation(instant: Temporal.Instant, zone: string): string {
  const usName = zoneName(instant, zone, "en-US");

  // The lookup uses US English and then British English in every browser, because together they
  // have the most abbreviations. US English has abbreviations only for American zones and writes other zones as
  // an offset, such as GMT+1. British English also has abbreviations for European zones, such as
  // BST and CET.
  return usName.startsWith("GMT+") || usName.startsWith("GMT-")
    ? zoneName(instant, zone, "en-GB")
    : usName;
}

/**
 * Formats the wall time of `instant` in `zone` for the locale. The `short` style writes hours and
 * minutes, such as `7:42 AM`, and the `medium` style adds seconds, such as `7:42:10 AM`.
 */
function clockTime(instant: Temporal.Instant, zone: string, timeStyle: "short" | "medium"): string {
  return new Intl.DateTimeFormat(navigator.language, { timeZone: zone, timeStyle }).format(
    instant.epochMilliseconds,
  );
}

/**
 * Returns the wall time of `instant` in `zone`, formatted for the locale: `7:42 AM` in US English
 * and `07:42` in British English.
 */
export function formatTime(instant: Temporal.Instant, zone: string): string {
  return clockTime(instant, zone, "short");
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
  return `${formatTime(instant, zone)} ${zoneAbbreviation(instant, zone)}`;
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
  const time = (instant: Temporal.Instant): string => clockTime(instant, zone, "medium");
  const startName = zoneAbbreviation(start, zone);
  const endName = zoneAbbreviation(end, zone);

  return startName === endName
    ? `${time(start)} – ${time(end)} ${endName}`
    : `${time(start)} ${startName} – ${time(end)} ${endName}`;
}

/**
 * Returns a label with both dates of the night that starts on `night`, such as
 * `Tue, Nov 24 → Wed, Nov 25`.
 */
export function nightLabel(night: Temporal.PlainDate): string {
  return `${dayLabel(night)} → ${dayLabel(night.add({ days: 1 }))}`;
}

/**
 * Returns the day and clock time of `instant` in `zone`, with seconds and the zone's abbreviation,
 * such as `Mon, Sep 14, 10:00:00 PM EDT`.
 */
export function formatDayTime(instant: Temporal.Instant, zone: string): string {
  // `timeStyle` selects the locale's standard time format. Intl can't combine it with the weekday,
  // month, and day fields, so two calls format the day and the time.
  return `${dayLabel(instant.toZonedDateTimeISO(zone).toPlainDate())}, ${clockTime(instant, zone, "medium")} ${zoneAbbreviation(instant, zone)}`;
}

/** Returns the weekday, month, and day of `date`, such as `Tue, Nov 24`. */
export function dayLabel(date: Temporal.PlainDate): string {
  return date.toLocaleString(navigator.language, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/**
 * Returns the short label of the night that starts on `night`, such as `Nov 24`. Chart axes use
 * it because the two dates that `nightLabel` returns are too wide for an axis label.
 */
export function shortNightLabel(night: Temporal.PlainDate): string {
  return night.toLocaleString(navigator.language, { month: "short", day: "numeric" });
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
  const utc = (date: Temporal.PlainDate): number => date.toZonedDateTime("UTC").epochMilliseconds;

  return new Intl.DateTimeFormat(navigator.language, { ...fields, timeZone: "UTC" }).formatRange(
    utc(from),
    utc(to),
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

/** Returns `value` rounded to `decimals` places, with the locale's separators, such as `1,204.5`. */
export function formatNumber(value: number, decimals: number): string {
  return new Intl.NumberFormat(navigator.language, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/**
 * Returns `value` rounded to the unit's decimals, followed by the unit, such as `4.2 min`. Returns an
 * en dash for a null value.
 */
export function formatMeasure(value: number | null, unit: ColumnUnit): string {
  return value === null ? "–" : `${formatNumber(value, unit.decimals)} ${unit.unit}`;
}

const BUCKET_NAMES: Record<SummaryStep, [one: string, many: string]> = {
  [SummaryStep.Night]: ["night", "nights"],
  [SummaryStep.Week]: ["week", "weeks"],
  [SummaryStep.Month]: ["month", "months"],
};

/**
 * Returns the caption for a range and its number of buckets, such as
 * `Sep 3 – Dec 1, 2026 · 14 weeks`. `formatDateRange` writes the dates, so a range across two
 * years includes both years, and a range of one night shows one date.
 */
export function rangeLabel({ step, from, to }: SummaryRange, buckets: number): string {
  const [one, many] = BUCKET_NAMES[step];

  return `${formatDateRange(from, to)} · ${String(buckets)} ${buckets === 1 ? one : many}`;
}

/**
 * Returns one value of a query result as text. A number rounds to its unit's decimals. A number
 * without a unit, such as a count, rounds to a whole number. An instant shows its date and time in `zone`,
 * such as `Dec 2, 5:14 AM EST`, and a date shows as `Dec 2`. A date and time without a zone shows
 * as written, such as `Dec 2, 5:14 AM`, and a time of day as `5:14 AM`. A null value is an en dash.
 */
export function formatCell(cell: Cell, unit: ColumnUnit | undefined, zone: string): string {
  if (cell === null) {
    return "–";
  }

  if (typeof cell === "number") {
    return formatNumber(cell, unit?.decimals ?? 0);
  }

  if (cell instanceof Temporal.Instant) {
    const date = cell.toZonedDateTimeISO(zone).toPlainDate();

    return `${shortNightLabel(date)}, ${formatInstant(cell, zone)}`;
  }

  if (cell instanceof Temporal.PlainDate) {
    return shortNightLabel(cell);
  }

  if (cell instanceof Temporal.PlainDateTime) {
    return `${shortNightLabel(cell.toPlainDate())}, ${formatWallTime(cell.toPlainTime())}`;
  }

  if (cell instanceof Temporal.PlainTime) {
    return formatWallTime(cell);
  }

  return String(cell);
}
