// The calendar takes JavaScript `Date` values, but the rest of the app uses Temporal.

/**
 * Converts a `Temporal.PlainDate` to the `Date` that a calendar takes: midnight on that day in the
 * browser's time zone. The calendar reads a `Date` in the browser's zone, so the day stays the
 * same in every zone.
 */
export function toDate(date: Temporal.PlainDate): Date {
  return new Date(date.year, date.month - 1, date.day);
}

/** Converts a `Date` from a calendar to the `Temporal.PlainDate` of its day in the browser's zone. */
export function fromDate(date: Date): Temporal.PlainDate {
  return new Temporal.PlainDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}
