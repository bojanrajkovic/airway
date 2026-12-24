import { formatDateLabel, formatTime } from "../lib/format.ts";

/** Returns the date and time of `instant` in `zone`, such as `Nov 15, 9:10 PM`. When `year` is true, it adds the year. */
export const formatSavedAt = (instant: Temporal.Instant, zone: string, year: boolean): string =>
  `${formatDateLabel(instant.toZonedDateTimeISO(zone).toPlainDate(), year)}, ${formatTime(instant, zone)}`;
