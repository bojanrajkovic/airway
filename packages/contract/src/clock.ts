/**
 * Returns the zone's UTC offset in `year` without daylight saving time, as `±HH:MM`. DST always
 * adds time, so in either hemisphere that offset is the smaller of the January and July offsets.
 */
export function getWinterOffset(zone: string, year: number): string {
  const firstOf = (month: number): Temporal.ZonedDateTime =>
    Temporal.ZonedDateTime.from({ timeZone: zone, year, month, day: 1, hour: 12 });
  const january = firstOf(1);
  const july = firstOf(7);

  return january.offsetNanoseconds <= july.offsetNanoseconds ? january.offset : july.offset;
}

/**
 * Converts a time on the CPAP's clock to an instant. The clock stays on the zone's winter offset
 * all year.
 */
export const toInstant = (time: Temporal.PlainDateTime, zone: string): Temporal.Instant =>
  time.toZonedDateTime(getWinterOffset(zone, time.year)).toInstant();

/**
 * Returns the instant that `night` opens. A night runs from noon to noon on the CPAP's clock, so
 * during daylight saving time it opens at 13:00 home time.
 */
export const getNightStart = (night: Temporal.PlainDate, zone: string): Temporal.Instant =>
  toInstant(night.toPlainDateTime("12:00"), zone);

/** Converts an instant to the time that the CPAP's clock shows. */
export const toDeviceTime = (at: Temporal.Instant, zone: string): Temporal.PlainDateTime =>
  at.toZonedDateTimeISO(getWinterOffset(zone, at.toZonedDateTimeISO(zone).year)).toPlainDateTime();
