import { DatePrecision } from "@airway/contract/notes/values";
import { expect, it } from "vitest";
import { formatNoteDate } from "../../src/notes/formatNoteDate.ts";

// Intl puts thin spaces around the en dash of a range.
const DASH = "\u2009–\u2009";
const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

it.each([
  {
    name: "a day",
    precision: DatePrecision.Day,
    first: "2026-11-12",
    last: null,
    shown: "Nov 12, 2026",
  },
  {
    name: "a day whose last night is its first",
    precision: DatePrecision.Day,
    first: "2026-11-12",
    last: "2026-11-12",
    shown: "Nov 12, 2026",
  },
  {
    name: "a day range in one month",
    precision: DatePrecision.Day,
    first: "2026-09-14",
    last: "2026-09-20",
    shown: `Sep 14${DASH}20, 2026`,
  },
  {
    name: "a day range across months",
    precision: DatePrecision.Day,
    first: "2026-09-28",
    last: "2026-10-03",
    shown: `Sep 28${DASH}Oct 3, 2026`,
  },
  {
    name: "a month",
    precision: DatePrecision.Month,
    first: "2026-10-01",
    last: null,
    shown: "Oct 2026",
  },
  {
    name: "a month range",
    precision: DatePrecision.Month,
    first: "2026-10-01",
    last: "2026-11-01",
    shown: `Oct${DASH}Nov 2026`,
  },
  { name: "a year", precision: DatePrecision.Year, first: "2025-01-01", last: null, shown: "2025" },
  {
    name: "a year range",
    precision: DatePrecision.Year,
    first: "2025-01-01",
    last: "2026-01-01",
    shown: `2025${DASH}2026`,
  },
])("formats $name", ({ precision, first, last, shown }) => {
  expect(
    formatNoteDate({
      datePrecision: precision,
      firstNight: date(first),
      lastNight: last === null ? null : date(last),
    }),
  ).toBe(shown);
});
