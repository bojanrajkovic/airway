import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import type { Cell } from "@airway/contract/api/query";
import type { ColumnUnit } from "@airway/contract/registry/units";

const LOCALE = "en-US";
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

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
  const usName = zoneName(instant, zone, LOCALE);

  // US English has abbreviations only for American zones and writes other zones as an offset,
  // such as GMT+1. British English also has abbreviations for European zones, such as BST and CET.
  return usName.startsWith("GMT+") || usName.startsWith("GMT-")
    ? zoneName(instant, zone, "en-GB")
    : usName;
}

/** Returns the wall time of `instant` in `zone` on a 24-hour clock, such as `07:42`. */
export function formatTime(instant: Temporal.Instant, zone: string): string {
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant.epochMilliseconds);
}

/**
 * Returns the wall time of `instant` in `zone`, on a 24-hour clock, with the zone's abbreviation,
 * such as `07:42 EST`. On a fall-back night, it formats the repeated 01:30 as
 * `01:30 EDT` and then `01:30 EST`. A zone with no abbreviation shows its offset, such as
 * `GMT+9`.
 */
export function formatInstant(instant: Temporal.Instant, zone: string): string {
  return `${formatTime(instant, zone)} ${zoneAbbreviation(instant, zone)}`;
}

/**
 * Returns the wall times of `start` and `end` in `zone`, with seconds, such as
 * `03:13:30 – 03:14:10 EST`. When the abbreviation changes between `start` and `end`, as it does
 * across a clock change, the range includes an abbreviation after each time, such as
 * `01:30:00 EDT – 01:10:00 EST`.
 */
export function formatTimeRange(
  start: Temporal.Instant,
  end: Temporal.Instant,
  zone: string,
): string {
  const time = (instant: Temporal.Instant): string =>
    new Intl.DateTimeFormat(LOCALE, {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format(instant.epochMilliseconds);
  const startName = zoneAbbreviation(start, zone);
  const endName = zoneAbbreviation(end, zone);

  return startName === endName
    ? `${time(start)} – ${time(end)} ${endName}`
    : `${time(start)} ${startName} – ${time(end)} ${endName}`;
}

/**
 * Returns a label with both dates of the night that starts on `night`, such as
 * `Tue Nov 24 → Wed Nov 25`.
 */
export function nightLabel(night: Temporal.PlainDate): string {
  return `${dayLabel(night)} → ${dayLabel(night.add({ days: 1 }))}`;
}

/**
 * Returns the day and clock time of `instant` in `zone`, with seconds and the zone's abbreviation,
 * such as `Mon Sep 14, 22:00:00 EDT`.
 */
export function formatDayTime(instant: Temporal.Instant, zone: string): string {
  const time = new Intl.DateTimeFormat(LOCALE, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(instant.epochMilliseconds);

  return `${dayLabel(instant.toZonedDateTimeISO(zone).toPlainDate())}, ${time} ${zoneAbbreviation(instant, zone)}`;
}

/** Returns the weekday, month, and day of `date`, such as `Tue Nov 24`. */
export function dayLabel(date: Temporal.PlainDate): string {
  return `${date.toLocaleString(LOCALE, { weekday: "short" })} ${date.toLocaleString(LOCALE, { month: "short", day: "numeric" })}`;
}

/**
 * Returns the short label of the night that starts on `night`, such as `Nov 24`. Chart axes use
 * it because the two dates that `nightLabel` returns are too wide for an axis label.
 */
export function shortNightLabel(night: Temporal.PlainDate): string {
  return night.toLocaleString(LOCALE, { month: "short", day: "numeric" });
}

/** Returns `seconds` as hours and minutes, rounded to the nearest minute, such as `7h 42m`. */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / SECONDS_PER_MINUTE);
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);

  return `${String(hours)}h ${String(minutes % MINUTES_PER_HOUR).padStart(2, "0")}m`;
}

/** Returns `value` rounded to `decimals` places, with US English separators, such as `1,204.5`. */
export function formatNumber(value: number, decimals: number): string {
  return new Intl.NumberFormat(LOCALE, {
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
 * `Sep 3 – Dec 1, 2026 · 14 weeks`. For a range across two years, the caption includes both
 * years, such as `Dec 1, 2026 – Jan 31, 2027 · 10 weeks`. For a range of one night, it shows one
 * date.
 */
export function rangeLabel({ step, from, to }: SummaryRange, buckets: number): string {
  const [one, many] = BUCKET_NAMES[step];
  const count = `${String(buckets)} ${buckets === 1 ? one : many}`;
  const end = `${shortNightLabel(to)}, ${String(to.year)}`;

  if (from.equals(to)) {
    return `${end} · ${count}`;
  }

  const start =
    from.year === to.year
      ? shortNightLabel(from)
      : `${shortNightLabel(from)}, ${String(from.year)}`;

  return `${start} – ${end} · ${count}`;
}

/**
 * Returns one value of a query result as text. A number rounds to its unit's decimals. A number
 * without a unit, such as a count, rounds to a whole number. An instant shows its date and time in `zone`,
 * such as `Dec 2, 05:14 EST`, and a date shows as `Dec 2`. A null value is an en dash.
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

  return String(cell);
}
