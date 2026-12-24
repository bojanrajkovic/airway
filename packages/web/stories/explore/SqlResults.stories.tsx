import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { SqlResults } from "../../src/explore/SqlResults.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";

const ZONE = "America/New_York";
const FIRST_NIGHT = Temporal.PlainDate.from("2026-11-02");
const FIRST_HOUR = Temporal.Instant.from("2026-12-02T03:00Z");
// Every value in these stories is synthetic.
const nights = Array.from({ length: 30 }, (_, index) => FIRST_NIGHT.add({ days: index }));

const meta = {
  component: SqlResults,
  decorators: [
    (Story) => (
      <HomeZoneProvider value={ZONE}>
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: {
    ranAt: Temporal.Instant.from("2026-12-03T02:14Z"),
    result: {
      columns: [
        { name: "night", kind: "date" },
        { name: "ahi", kind: "number", unit: { unit: "", decimals: 1 } },
        { name: "leak_p95", kind: "number", unit: { unit: "L/s", decimals: 2 } },
        { name: "mode", kind: "text" },
      ],
      rows: nights.map((night, index) => [
        night,
        2 + (index % 5) * 0.4,
        // The fourth night has a null leak value, so the `leak_p95` line breaks there.
        index === 3 ? null : 0.2 + (index % 4) * 0.02,
        "APAP",
      ]),
      truncated: false,
    },
  },
} satisfies Meta<typeof SqlResults>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A result with one row per night renders a chart for each of the two number columns, then the table. */
export const NightColumn: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("heading", { name: "ahi" })).toBeVisible();
    await expect(canvas.getByRole("heading", { name: "leak_p95 L/s" })).toBeVisible();
    await expect(canvas.getByRole("columnheader", { name: "leak_p95 · L/s" })).toBeVisible();
    // The header row and 30 nights.
    await expect(canvas.getAllByRole("row")).toHaveLength(31);
    // Every leak value has two decimals, because the column's `unit.decimals` is 2.
    await expect(canvas.getAllByRole("gridcell", { name: "0.20" })).not.toHaveLength(0);
  },
};

/** One row per hour of a night, with a `timestamptz` column on a time axis. */
export const TimeColumn: Story = {
  args: {
    result: {
      columns: [
        { name: "hour", kind: "timestamp" },
        { name: "events", kind: "number" },
      ],
      rows: Array.from({ length: 8 }, (_, index) => [
        FIRST_HOUR.add({ hours: index }),
        (index * 3) % 7,
      ]),
      truncated: false,
    },
  },
};

/**
 * One row per hour, with a `timestamp` column that has no zone. Clocks in New York skip 2:00 AM on
 * 2026-03-08, and the wall axis still shows that hour.
 */
export const WallTimeColumn: Story = {
  args: {
    result: {
      columns: [
        { name: "hour", kind: "datetime" },
        { name: "events", kind: "number" },
      ],
      rows: Array.from({ length: 6 }, (_, index) => [
        Temporal.PlainDateTime.from("2026-03-08T00:00").add({ hours: index }),
        (index * 3) % 7,
      ]),
      truncated: false,
    },
  },
};

/** A week has no rows, so each line crosses a space that's a week wide. */
export const MissingNights: Story = {
  args: {
    result: {
      ...meta.args.result,
      rows: meta.args.result.rows.filter((_, index) => index < 10 || index >= 17),
    },
  },
};

/**
 * One row per night across New Year. The axis covers two years, so the first tick and the tick on
 * Jan 1 show the year under the date.
 */
export const AcrossNewYear: Story = {
  args: {
    result: {
      ...meta.args.result,
      rows: meta.args.result.rows.map((row, index) => [
        Temporal.PlainDate.from("2026-12-18").add({ days: index }),
        ...row.slice(1),
      ]),
    },
  },
};

/**
 * One row per event across New Year. One start time has a second other than 0, and the start
 * dates fall in two years, so every cell in the `start` column shows its seconds and its year.
 */
export const SecondsAndYears: Story = {
  args: {
    result: {
      columns: [
        { name: "start", kind: "timestamp" },
        { name: "duration", kind: "number" },
      ],
      rows: [
        [Temporal.Instant.from("2026-12-31T08:14:07Z"), 12],
        [Temporal.Instant.from("2027-01-01T09:30:00Z"), 18],
      ],
      truncated: false,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("rowheader", { name: "Dec 31, 2026, 3:14:07 AM EST" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("rowheader", { name: "Jan 1, 2027, 4:30:00 AM EST" }),
    ).toBeVisible();
  },
};

/** One row per week, with the `timestamptz` that `date_trunc('week', ...)` returns. */
export const WeekColumn: Story = {
  args: {
    result: {
      columns: [
        { name: "week", kind: "timestamp" },
        { name: "avg_ahi", kind: "number" },
      ],
      rows: Array.from({ length: 12 }, (_, index) => [
        Temporal.PlainDate.from("2026-09-07")
          .add({ weeks: index })
          .toZonedDateTime(ZONE)
          .toInstant(),
        2 + ((index * 5) % 7) / 4,
      ]),
      truncated: false,
    },
  },
};

/** Three rows per night, so the result has a table and no chart. */
export const RepeatedNights: Story = {
  args: {
    result: {
      columns: [
        { name: "night", kind: "date" },
        { name: "type", kind: "text" },
        { name: "count", kind: "number" },
      ],
      rows: nights.slice(0, 4).flatMap((night, index) => [
        [night, "central_apnea", 1 + (index % 2)],
        [night, "hypopnea", 11 + index],
        [night, "obstructive_apnea", 5 + (index % 3)],
      ]),
      truncated: false,
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("heading", { name: "count" })).toBeNull();
    await expect(canvas.getAllByRole("row")).toHaveLength(13);
  },
};

/** The statement returned more rows than the limit. */
export const Truncated: Story = {
  args: { result: { ...meta.args.result, truncated: true } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/more than 10,000 rows/v)).toBeVisible();
  },
};
