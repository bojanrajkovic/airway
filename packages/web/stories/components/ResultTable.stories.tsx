import type { Meta, StoryObj } from "@storybook/react-vite";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { ResultTable } from "../../src/components/ResultTable.tsx";

const meta = {
  component: ResultTable,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: {
    "aria-label": "Sessions",
    id: "sessions",
    columns: [
      { key: "b0", label: "session", kind: "integer" },
      { key: "c0", label: "MIN(ts)", kind: "timestamp" },
      { key: "c1", label: "SUM(duration)", kind: "number", unit: { unit: "s", decimals: 1 } },
    ],
    rows: [
      { id: "1", cells: [1, Temporal.Instant.from("2026-12-02T03:05Z"), 412.5], lead: null },
      { id: "2", cells: [2, Temporal.Instant.from("2026-12-02T08:41Z"), 96.25], lead: null },
      { id: "3", cells: [3, null, null], lead: null },
    ],
    footer: ["All sessions", Temporal.Instant.from("2026-12-02T03:05Z"), 508.75],
  },
} satisfies Meta<typeof ResultTable>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Numbers in their unit, a time in the home zone, an empty value, and a footer row. */
export const Default: Story = {};

/** A bar before each number of two columns, an empty value without a bar, and no footer. */
export const Bars: Story = {
  args: {
    "aria-label": "Events by type",
    id: "events",
    columns: [
      { key: "b0", label: "type", kind: "enum" },
      { key: "c0", label: "COUNT", kind: "integer", barMax: 1204 },
      {
        key: "c1",
        label: "AVG(duration)",
        kind: "number",
        unit: { unit: "s", decimals: 1 },
        barMax: 21.5,
      },
    ],
    rows: [
      { id: "1", cells: ["hypopnea", 1204, 14.25], lead: null },
      { id: "2", cells: ["central_apnea", 312, 11.5], lead: null },
      { id: "3", cells: ["obstructive_apnea", 87, 21.5], lead: null },
      { id: "4", cells: ["rera", 9, null], lead: null },
    ],
    footer: null,
  },
};
