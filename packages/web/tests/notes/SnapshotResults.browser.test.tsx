import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { SnapshotResults } from "../../src/notes/SnapshotResults.tsx";
import "../../src/styles/base.css";
import { GROUPS_SNAPSHOT, NIGHTS_SNAPSHOT } from "../support/findings.ts";

it("shows the snapshot's run time, row count, and table, and the message for a cut snapshot", async () => {
  const snapshot = {
    ...GROUPS_SNAPSHOT,
    result: { ...GROUPS_SNAPSHOT.result, truncated: true },
  };
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <SnapshotResults markers={[]} outdated={false} snapshot={snapshot} />
    </HomeZoneProvider>,
  );

  await expect.element(screen.getByRole("heading", { name: "Results" })).toBeVisible();
  await expect.element(screen.getByText("Ran Dec 2 at 9:14 AM EST · 4 rows")).toBeVisible();
  expect(screen.getByText("Outdated.").query()).toBeNull();
  await expect.element(screen.getByRole("gridcell", { name: "1,204" })).toBeVisible();
  await expect
    .element(screen.getByText("so the table shows only the first 4", { exact: false }))
    .toBeVisible();
  expect(screen.getByRole("img").query()).toBeNull();
});

it("shows the Outdated banner for an outdated snapshot", async () => {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <SnapshotResults markers={[]} outdated snapshot={GROUPS_SNAPSHOT} />
    </HomeZoneProvider>,
  );

  await expect.element(screen.getByText("Outdated.")).toBeVisible();
  await expect
    .element(
      screen.getByText("airway's calculations have changed since this finding was saved.", {
        exact: false,
      }),
    )
    .toBeVisible();
});

it("charts each calculation of a snapshot with one row per night", async () => {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <SnapshotResults markers={[]} outdated={false} snapshot={NIGHTS_SNAPSHOT} />
    </HomeZoneProvider>,
  );

  await expect.element(screen.getByRole("img", { name: "Line chart of COUNT" })).toBeVisible();
  await expect
    .element(screen.getByRole("img", { name: "Line chart of AVG(duration)" }))
    .toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "COUNT", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "AVG(duration) s" })).toBeVisible();
  await expect.element(screen.getByRole("rowheader", { name: "Nov 28" })).toBeVisible();
});
