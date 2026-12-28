import type { QuerySpec } from "@airway/contract/query/spec";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import { Builder } from "../../src/explore/Builder.tsx";
import { createQuery } from "../../src/explore/draft.ts";
import { ExplorerLayout } from "../../src/explore/ExplorerLayout.tsx";
import { RunActions } from "../../src/explore/RunActions.tsx";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { querySpec } from "../../tests/support/results.ts";
import { withRouterAt } from "../support/router.tsx";

const meta = {
  component: Builder,
  args: {
    draft: createQuery(),
    imported: {
      first: Temporal.PlainDate.from("2026-10-24"),
      last: Temporal.PlainDate.from("2026-12-02"),
    },
    lastNight: Temporal.PlainDate.from("2026-12-02"),
    onChange: fn(),
    onRun: fn(),
  },
  decorators: [withRouterAt("/explore")],
  parameters: { gutter: false },
  // The story keeps the draft in React state and renders the builder in the explorer's layout.
  render: function Render(args) {
    const [draft, setDraft] = useState<QuerySpec>(args.draft);

    return (
      <AppShell
        status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
      >
        <ExplorerLayout
          current="builder"
          actions={
            <RunActions
              canRun
              edited={draft !== args.draft}
              status={{ kind: "idle" }}
              onRun={() => {
                args.onRun();
              }}
            />
          }
          editor={<Builder {...args} draft={draft} onChange={setDraft} />}
          onPanelOpenChange={() => undefined}
          panel={null}
          panelLabel="Rows and history"
          panelOpen={false}
          results={null}
        />
      </AppShell>
    );
  },
} satisfies Meta<typeof Builder>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A new query, which counts nights over the last 30 nights. */
export const NewQuery: Story = {};

/** A switch from events to nights, which removes the clauses that nights can't use. */
export const RemovedClauses: Story = {
  args: {
    draft: querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 90 },
      calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
      where: { column: "duration", op: ">=", value: 10 },
      breakdowns: ["type"],
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("combobox", { name: "Dataset" }));
    await userEvent.click(await screen.findByRole("option", { name: "nights" }));
    await expect(
      canvas.getByText(
        "Removed unsupported clauses: P95(duration), filter on duration, breakdown by type.",
      ),
    ).toBeVisible();
    await expect(canvas.getByText("Edited, not run yet")).toBeVisible();
  },
};

/** A switch from sessions to nights, which can't use the 15m step. */
export const StepReset: Story = {
  args: {
    draft: querySpec({ v: 2, dataset: "sessions", nights: { last: 7 }, granularity: "15m" }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("combobox", { name: "Dataset" }));
    await userEvent.click(await screen.findByRole("option", { name: "nights" }));
    await expect(
      canvas.getByText("Step changed to Auto because nights doesn’t have a 15m step."),
    ).toBeVisible();
  },
};

/** The Dataset select, open. */
export const DatasetOpen: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("combobox", { name: "Dataset" }));
    const listbox = await screen.findByRole("listbox");
    // The popover fades in, so the list becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(listbox).toBeVisible();
    });
  },
};

/** The Step select open for nights, where Night is the shortest step. */
export const StepNights: Story = {
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Auto picks Night for 30 nights")).toBeVisible();
    await userEvent.click(canvas.getByRole("combobox", { name: "Step" }));
    const options = await screen.findAllByRole("option");
    await expect(options.map((option) => option.textContent)).toStrictEqual([
      "Auto",
      "None (totals only)",
      "Night",
      "Week",
      "Month",
    ]);
  },
};

/** The Step select open for sessions over 7 nights, where 30s is the shortest step. */
export const StepSessions: Story = {
  args: {
    draft: querySpec({ v: 2, dataset: "sessions", nights: { last: 7 }, granularity: "auto" }),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Auto picks 1h for 7 nights")).toBeVisible();
    await userEvent.click(canvas.getByRole("combobox", { name: "Step" }));
    const option = await screen.findByRole("option", { name: "30s" });
    // The popover fades in, so the option becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(option).toBeVisible();
    });
  },
};

const eventsQuery = (calculations: unknown[], breakdowns: string[] = []): QuerySpec =>
  querySpec({ v: 2, dataset: "events", nights: { last: 90 }, calculations, breakdowns });

/** A calculation's editor, with the Column list open on the one metric that P95 can use. */
export const CalculationEditor: Story = {
  args: { draft: eventsQuery([{ op: "COUNT" }, { op: "P95", column: "duration" }]) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "P95(duration) · s" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Column" }));
    const option = await screen.findByRole("option", { name: /^duration/v });
    // The popover fades in, so the option becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(option).toBeVisible();
    });
  },
};

/** A new calculation, with AVG chosen and the Column list open on the metrics of nights. */
export const NewCalculation: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add calculation" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Operation" }));
    await userEvent.click(await screen.findByRole("option", { name: "AVG" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Column" }));
    const option = await screen.findByRole("option", { name: /^ahi/v });
    // The popover fades in, so the option becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(option).toBeVisible();
    });
  },
};

/** A query with ten calculations, the most that a query can have. */
export const CalculationLimit: Story = {
  args: {
    draft: eventsQuery([
      { op: "COUNT" },
      ...["P50", "P75", "P90", "P95", "P99", "AVG", "MIN", "MAX", "SUM"].map((op) => ({
        op,
        column: "duration",
      })),
    ]),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Add calculation" })).toBeDisabled();
  },
};

/** A new breakdown, with the Column list open on the columns that events can break down by. */
export const NewBreakdown: Story = {
  args: { draft: eventsQuery([{ op: "COUNT" }], ["type"]) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add breakdown" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Column" }));
    const option = await screen.findByRole("option", { name: /^source/v });
    // The popover fades in, so the option becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(option).toBeVisible();
    });
  },
};

/** A query with three breakdowns, the most that a query can have. */
export const BreakdownLimit: Story = {
  args: { draft: eventsQuery([{ op: "COUNT" }], ["type", "source", "session"]) },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Add breakdown" })).toBeDisabled();
  },
};

/** A query with a breakdown and no orders, so the Order row shows how the server ranks the groups. */
export const DefaultRank: Story = {
  args: { draft: eventsQuery([{ op: "COUNT" }, { op: "P95", column: "duration" }], ["type"]) },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Groups rank by COUNT, descending")).toBeVisible();
    await expect(canvas.getByRole("textbox", { name: "Limit" })).toHaveValue("100");
  },
};

/** An order's editor, with the order by P95(duration) set to ascending. */
export const OrderEditor: Story = {
  args: {
    draft: querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 90 },
      calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
      breakdowns: ["type"],
      orders: [{ op: "P95", column: "duration", order: "ascending" }],
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "P95(duration), ascending" }));
    const direction = await screen.findByRole("button", { name: "Ascending" });
    // The popover fades in, so the toggle becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(direction).toBeVisible();
    });
    await expect(direction).toHaveAttribute("aria-pressed", "true");
  },
};

/**
 * A query with an order on its calculation and on its breakdown. The Order row hides the add button.
 * In the second order's popover, Move earlier is enabled and Move later is disabled.
 */
export const EveryOrder: Story = {
  args: {
    draft: querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 90 },
      calculations: [{ op: "COUNT" }],
      breakdowns: ["type"],
      orders: [
        { op: "COUNT", order: "descending" },
        { column: "type", order: "ascending" },
      ],
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByRole("button", { name: "Add order" })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "type, ascending" }));
    const earlier = await screen.findByRole("button", { name: "Move earlier" });
    // The popover fades in, so the button becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(earlier).toBeVisible();
    });
    await expect(screen.getByRole("button", { name: "Move later" })).toBeDisabled();
  },
};

/** A change from 7 to 30 nights, which a 30s step can't cover. */
export const NightsStepReset: Story = {
  args: {
    draft: querySpec({ v: 2, dataset: "samples", nights: { last: 7 }, granularity: "30s" }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Last 30 nights" }));
    await expect(
      canvas.getByText("Step changed to Auto because a 30s step covers at most 7 nights."),
    ).toBeVisible();
  },
};

const filtered = querySpec({
  v: 2,
  dataset: "events",
  nights: { last: 30 },
  where: {
    and: [
      { column: "duration", op: ">=", value: 10 },
      { column: "type", op: "in", value: ["obstructive_apnea", "hypopnea"] },
      { column: "hour_of_night", op: "exists" },
    ],
  },
});

/** Opens the editor of a filter on a number column. The Value field's label has the column's unit. */
export const FilterEditor: Story = {
  args: { draft: filtered },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "duration ≥ 10 s" }));
    const field = await screen.findByRole("textbox", { name: "Value (s)" });
    // The popover fades in, so the field becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(field).toBeVisible();
    });
  },
};

/** Opens the editor of a filter with several fixed values. The select lists them by name. */
export const FilterValues: Story = {
  args: { draft: filtered },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "type in Obstructive apnea, Hypopnea" }),
    );
    const values = await screen.findByRole("combobox", { name: "Values" });
    // The popover fades in, so the select becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(values).toBeVisible();
    });
  },
};

const timed = querySpec({
  v: 2,
  dataset: "events",
  nights: { last: 30 },
  where: {
    and: [
      { column: "outside_mask_on", op: "=", value: true },
      { column: "ts", op: "<", value: "2026-12-02T02:00:00-05:00" },
    ],
  },
});

/** Opens the editor of a filter on a yes/no column. The editor shows a switch. */
export const FilterSwitch: Story = {
  args: { draft: timed },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "outside_mask_on = true" }));
    const value = await screen.findByRole("switch", { name: "True" });
    // The popover fades in, so the switch becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(value).toBeVisible();
    });
  },
};

/** Opens the editor of a filter on a time column. The field shows the time in the home zone. */
export const FilterTime: Story = {
  args: { draft: timed },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "ts < Wed, Dec 2, 2:00:00 AM EST" }));
    const field = await screen.findByLabelText("Value");
    // The popover fades in, so the field becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(field).toBeVisible();
    });
    await expect(field).toHaveValue("2026-12-02T02:00");
  },
};

/** Opens the editor of a filter on a list of whole numbers. The editor shows a chip for each number. */
export const FilterNumbers: Story = {
  args: {
    draft: querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 30 },
      where: { column: "hour_of_night", op: "in", value: [2, 3, 4] },
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "hour_of_night in 2, 3, 4" }));
    const field = await screen.findByRole("textbox", { name: "Add a value" });
    // The popover fades in, so the field becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(field).toBeVisible();
    });
  },
};

const grouped = querySpec({
  v: 2,
  dataset: "events",
  nights: { last: 90 },
  calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
  where: {
    or: [
      { column: "duration", op: ">=", value: 10 },
      { column: "type", op: "=", value: "hypopnea" },
    ],
  },
  breakdowns: ["type"],
  havings: [
    { calculate_op: "COUNT", op: ">", value: 5 },
    { calculate_op: "P95", column: "duration", op: "<", value: 60 },
  ],
});

const nested = querySpec({
  v: 2,
  dataset: "events",
  nights: { last: 90 },
  where: {
    and: [
      { column: "source", op: "=", value: "resmed" },
      {
        or: [
          { column: "type", op: "=", value: "hypopnea" },
          {
            and: [
              { column: "type", op: "=", value: "obstructive_apnea" },
              { column: "duration", op: ">=", value: 10 },
            ],
          },
        ],
      },
    ],
  },
  breakdowns: ["type"],
});

/** Filters with three levels of groups, the most that a query can have. */
export const FilterGroups: Story = {
  args: { draft: nested },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "or, change to and" })).toBeEnabled();
    await expect(
      canvas.getAllByRole("button", { name: "Add filter inside these brackets" }),
    ).toHaveLength(2);
  },
};

/** The filter groups at a phone's width, where the row wraps and brackets stay beside their filter. */
export const PhoneFilterGroups: Story = {
  globals: { viewport: { value: "mobile2" } },
  args: { draft: nested },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }));
    await expect(canvas.getByRole("button", { name: "or, change to and" })).toBeVisible();
  },
};

/** Opens the editor of a having on a metric. The Value field's label has the calculation's unit. */
export const HavingEditor: Story = {
  args: { draft: grouped },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "P95(duration) < 60 s" }));
    const field = await screen.findByRole("textbox", { name: "Value (s)" });
    // The popover fades in, so the field becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(field).toBeVisible();
    });
  },
};

/** A range of 14 nights leaves every preset unselected. */
export const OtherNightCount: Story = {
  args: { draft: querySpec({ v: 2, dataset: "nights", nights: { last: 14 } }) },
};

const fixed = querySpec({
  v: 2,
  dataset: "nights",
  nights: { from: "2026-10-01", to: "2026-12-02" },
});

/** Two dates select Custom. The first date is before the imported nights, which start on Oct 24. */
export const NightsOutsideImports: Story = {
  args: { draft: fixed },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The imported nights are Oct 24 – Dec 2, 2026.")).toBeVisible();
  },
};

/** Opens the calendar on a Custom range. The days outside the imported nights are disabled. */
export const NightsCalendar: Story = {
  args: {
    draft: querySpec({
      v: 2,
      dataset: "nights",
      nights: { from: "2026-11-09", to: "2026-11-22" },
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^Dates/v }));
    const dialog = await screen.findByRole("dialog");
    // The popover fades in, so the dialog becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(dialog).toBeVisible();
    });
  },
};

const longQuery = querySpec({
  v: 2,
  dataset: "events",
  nights: { last: 90 },
  calculations: [
    { op: "COUNT" },
    { op: "P95", column: "duration" },
    { op: "AVG", column: "duration" },
  ],
  breakdowns: ["type", "source", "hour_of_night"],
});

/** The builder at a phone's width, where a long summary wraps beside the Edit button. */
export const PhoneSummary: Story = {
  globals: { viewport: { value: "mobile2" } },
  args: { draft: longQuery },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        "COUNT, P95(duration), AVG(duration) of events by type, source, hour_of_night, last 90 nights",
      ),
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Add calculation" })).toBeNull();
  },
};

/** The builder at a phone's width after the Edit button shows the rows. */
export const PhoneEditing: Story = {
  globals: { viewport: { value: "mobile2" } },
  args: { draft: longQuery },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }));
    await expect(canvas.getByRole("button", { name: "Add calculation" })).toBeVisible();
  },
};
