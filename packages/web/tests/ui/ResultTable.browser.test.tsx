import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";
import styles from "../../src/ui/ResultTable.module.css";
import { ResultTable } from "../../src/ui/ResultTable.tsx";

it("draws a bar in each body cell of a column with barMax, sized to the value's share of barMax", async () => {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <ResultTable
        aria-label="Events by type"
        columns={[
          { key: "b0", label: "type", kind: "enum" },
          { key: "c0", label: "COUNT", kind: "integer", barMax: 120 },
        ]}
        footer={["All groups", 150]}
        id="events"
        rows={[
          { id: "1", cells: ["hypopnea", 120], lead: null },
          { id: "2", cells: ["central_apnea", 30], lead: null },
          { id: "3", cells: ["obstructive_apnea", null], lead: null },
        ]}
      />
    </HomeZoneProvider>,
  );

  await expect.element(screen.getByRole("rowheader", { name: "hypopnea" })).toBeVisible();

  const widths = [...screen.container.querySelectorAll(`.${styles.bar}`)].map(
    (bar) => bar.getBoundingClientRect().width,
  );
  const [full = 0, quarter = 0] = widths;

  // Only the two body cells with a number draw a bar.
  expect(widths).toHaveLength(2);
  expect(full).toBeGreaterThan(0);
  expect(quarter / full).toBeCloseTo(0.25, 1);
  // The number stays in the cell as text.
  await expect.element(screen.getByRole("gridcell", { name: "120" })).toBeVisible();
});
