import { afterEach, describe, expect, it, vi } from "vitest";
import { fromDate, toDate } from "../../src/lib/dates.ts";

describe("toDate and fromDate", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // West of UTC, a `Date` built from an ISO date string is the evening before in local time.
  it.each(["America/Los_Angeles", "UTC", "Pacific/Kiritimati"])(
    "round-trip a day in %s",
    (zone) => {
      vi.stubEnv("TZ", zone);

      for (const iso of ["2026-01-31", "2028-02-29", "2026-12-31", "2027-01-01"]) {
        const date = toDate(Temporal.PlainDate.from(iso));

        expect([date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours()]).toEqual([
          Number(iso.slice(0, 4)),
          Number(iso.slice(5, 7)),
          Number(iso.slice(8, 10)),
          0,
        ]);
        expect(fromDate(date).toString()).toBe(iso);
      }
    },
  );
});
