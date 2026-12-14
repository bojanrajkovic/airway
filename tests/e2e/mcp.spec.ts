import { type AgentResult, agentResult } from "@airway/contract/api/agent";
import { call, type Client, connectClient } from "@airway/testing/mcp";
import { z } from "zod";
import { LOCAL_AUTHOR_NAME } from "../support/cpap-data.ts";
import { expect, test as base } from "./fixtures.ts";
import { BASE_URL, lastNight, syntheticOptions } from "./server.ts";

/**
 * Extends `test` with `agent`, an MCP client connected to the server's /mcp route over Streamable
 * HTTP.
 */
const test = base.extend<{ agent: Client }>({
  agent: async ({}, use) => {
    const client = await connectClient(new URL(`${BASE_URL}/mcp`));

    await use(client);

    await client.close();
  },
});

// A count of events by type over the 10 base synthetic nights, with one row for each type.
const EVENTS_BY_TYPE = {
  dataset: "events",
  nights: { from: String(syntheticOptions().start), to: String(lastNight()) },
  breakdowns: ["type"],
};
// The app labels an agent's notes with "Agent for" and the local author's first name.
const AGENT = `Agent for ${LOCAL_AUTHOR_NAME.split(" ")[0] ?? ""}`;
const linked = z.object({ link: z.string() });
const catalog = z.object({ datasets: z.array(z.object({ name: z.string() })) });

/** Pairs the rows that run_query returned with the short link to its query. */
type Ran = { rows: AgentResult["rows"]; shortLink: string };

/** Calls run_query for the count of events by type, and returns its rows and its short link. */
async function eventsByType(agent: Client): Promise<Ran> {
  const ran = await call(agent, "run_query", EVENTS_BY_TYPE);
  expect(ran).toMatchObject({ isError: false });
  const { rows, short_link: shortLink = "" } = agentResult.parse(JSON.parse(ran.text));
  expect(shortLink).not.toBe("");

  return { rows, shortLink };
}

/** Returns the label that the explorer shows for an event type, such as "Central apnea". */
function typeLabel(type: unknown): string {
  const words = String(type).replaceAll("_", " ");

  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

test("the short link from run_query opens the explorer with the rows that the agent received", async ({
  agent,
  page,
}) => {
  const described = await call(agent, "describe_datasets", {});
  const { rows, shortLink } = await eventsByType(agent);

  expect(catalog.parse(JSON.parse(described.text)).datasets.map(({ name }) => name)).toEqual(
    expect.arrayContaining(["nights", "events"]),
  );
  expect(rows.length).toBeGreaterThan(1);

  await page.goto(shortLink);

  const results = page.getByRole("grid", { name: "Results" });
  await expect(results.getByRole("rowheader")).toHaveText([
    ...rows.map(([type]) => typeLabel(type)),
    "All groups",
  ]);

  for (const [type, count] of rows) {
    await expect(
      results
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: typeLabel(type), exact: true }) })
        .getByRole("gridcell"),
    ).toHaveText(String(count));
  }
});

test("run_sql on an unknown column returns Postgres's error message to the agent", async ({
  agent,
}) => {
  const ran = await call(agent, "run_sql", { sql: "select missing from nights" });

  expect(ran).toEqual({ text: 'column "missing" does not exist', isError: true });
});

test("/notes shows a note from add_note with the agent's label", async ({ agent, page }) => {
  const added = await call(agent, "add_note", {
    first_night: String(lastNight()),
    category: "other",
    body: "Synthetic note from an agent.",
  });

  expect(added).toMatchObject({ isError: false });

  await page.goto("/notes");

  await expect(page.getByRole("link", { name: /Synthetic note from an agent/v })).toContainText(
    AGENT,
  );
});

test("the link from save_finding opens the finding with the rows that run_query returned", async ({
  agent,
  page,
}) => {
  const { rows, shortLink } = await eventsByType(agent);
  const saved = await call(agent, "save_finding", {
    short_link: shortLink,
    body: "Synthetic finding from an agent.",
  });

  expect(saved).toMatchObject({ isError: false });

  await page.goto(linked.parse(JSON.parse(saved.text)).link);

  await expect(page).toHaveURL(/\/notes\/\d+$/v);
  const finding = page.getByRole("article");
  await expect(finding.getByText("Synthetic finding from an agent.")).toBeVisible();
  await expect(finding.getByText(`${AGENT} · added`)).toBeVisible();
  // The finding shows the stored rows, so the snapshot lists each type as the agent received it,
  // such as "central_apnea".
  const snapshot = finding.getByRole("grid", { name: "Snapshot" });
  await expect(snapshot.getByRole("rowheader")).toHaveText(rows.map(([type]) => String(type)));
  await expect(snapshot.getByRole("gridcell")).toHaveText(rows.map(([, count]) => String(count)));
});
