import {
  CalendarDate,
  GregorianCalendar,
  parseAbsolute,
  Time,
  toCalendar,
  type ZonedDateTime,
} from "@internationalized/date";

// The date components take @internationalized/date values, but the rest of the app uses Temporal.

/** Converts a `Temporal.PlainDate` to the `CalendarDate` that a date field or calendar takes. */
export function toCalendarDate(date: Temporal.PlainDate): CalendarDate {
  return new CalendarDate(date.year, date.month, date.day);
}

/**
 * Converts a `CalendarDate` from a date field or calendar to a `Temporal.PlainDate`. A date in
 * another calendar, such as the Japanese calendar, converts to the same day in the ISO calendar.
 */
export function fromCalendarDate(date: CalendarDate): Temporal.PlainDate {
  const gregorian = toCalendar(date, new GregorianCalendar());

  return new Temporal.PlainDate(gregorian.year, gregorian.month, gregorian.day);
}

/**
 * Converts a `Temporal.PlainTime` to the `Time` that a time field takes. `Time` has
 * millisecond precision, so the conversion drops microseconds and nanoseconds.
 */
export function toTime(time: Temporal.PlainTime): Time {
  return new Time(time.hour, time.minute, time.second, time.millisecond);
}

/** Converts a `Time` from a time field to a `Temporal.PlainTime`. */
export function fromTime(time: Time): Temporal.PlainTime {
  return new Temporal.PlainTime(time.hour, time.minute, time.second, time.millisecond);
}

/**
 * Converts `instant` to the `ZonedDateTime` in `zone` that a date field takes as its value. `ZonedDateTime` has millisecond precision, so the conversion drops microseconds and
 * nanoseconds.
 */
export function toZonedDateTime(instant: Temporal.Instant, zone: string): ZonedDateTime {
  return parseAbsolute(instant.toString(), zone);
}

/**
 * Converts a `ZonedDateTime` from a date field to a `Temporal.Instant`. The value includes its
 * offset, so the two 01:30s on the night the clocks go back convert to different instants.
 */
export function fromZonedDateTime(value: ZonedDateTime): Temporal.Instant {
  return Temporal.Instant.from(value.toAbsoluteString());
}
