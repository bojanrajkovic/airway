import { CalendarDate, JapaneseCalendar, Time, toCalendar } from "@internationalized/date";
import { describe, expect, it } from "vitest";
import {
  fromCalendarDate,
  fromTime,
  fromZonedDateTime,
  toCalendarDate,
  toTime,
  toZonedDateTime,
} from "../../src/lib/dates.ts";

describe("toCalendarDate and fromCalendarDate", () => {
  it.each([
    "2026-01-31",
    "2026-02-01",
    "2028-02-28",
    "2028-02-29",
    "2028-03-01",
    "2026-12-31",
    "2027-01-01",
  ])("round-trips %s", (iso) => {
    const date = Temporal.PlainDate.from(iso);
    const calendarDate = toCalendarDate(date);

    expect(calendarDate.toString()).toBe(iso);
    expect(fromCalendarDate(calendarDate).equals(date)).toBe(true);
  });

  it("converts a Japanese calendar date to the same day", () => {
    const japanese = toCalendar(new CalendarDate(2026, 11, 24), new JapaneseCalendar());

    expect(fromCalendarDate(japanese).toString()).toBe("2026-11-24");
  });
});

describe("toTime and fromTime", () => {
  it.each(["00:00:00", "01:30:00", "07:42:15", "23:59:59.999"])("round-trips %s", (iso) => {
    const time = Temporal.PlainTime.from(iso);
    const ariaTime = toTime(time);

    expect(fromTime(ariaTime).equals(time)).toBe(true);
  });

  it("reads the hour, minute, second, and millisecond of a Time", () => {
    expect(fromTime(new Time(21, 14, 5, 250)).toString()).toBe("21:14:05.25");
  });

  it("toTime drops microseconds and nanoseconds", () => {
    expect(fromTime(toTime(Temporal.PlainTime.from("07:42:15.123456789"))).toString()).toBe(
      "07:42:15.123",
    );
  });
});

describe("toZonedDateTime and fromZonedDateTime", () => {
  const ZONE = "America/New_York";

  it("shows an instant as the date and time in the zone", () => {
    const zoned = toZonedDateTime(Temporal.Instant.from("2026-12-02T07:00:00Z"), ZONE);

    expect(zoned.toString()).toBe("2026-12-02T02:00:00-05:00[America/New_York]");
  });

  // The clocks go back at 06:00Z on November 1, 2026, so 01:30 happens twice.
  it.each(["2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"])(
    "round-trips %s, one of the two 01:30s on the night the clocks go back",
    (iso) => {
      const instant = Temporal.Instant.from(iso);
      const zoned = toZonedDateTime(instant, ZONE);

      expect(zoned.hour).toBe(1);
      expect(zoned.minute).toBe(30);
      expect(fromZonedDateTime(zoned).equals(instant)).toBe(true);
    },
  );
});
