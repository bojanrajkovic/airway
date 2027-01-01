import type { Page } from "@playwright/test";
import type { Received } from "./collector.ts";
import { expect, test } from "./fixtures.ts";
import { COLLECTOR_URL_VARIABLE } from "./server.ts";

/** Returns everything that the collector has received from the server and every test's browser. */
async function readCollector(): Promise<Received> {
  const url = process.env[COLLECTOR_URL_VARIABLE];

  if (url === undefined) {
    throw new Error(`Global setup didn't set ${COLLECTOR_URL_VARIABLE}.`);
  }

  const response = await fetch(url);

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the test collector's own type
  return (await response.json()) as Received;
}

/** Returns the trace ID that the server wrote into the page. */
async function getTraceId(page: Page): Promise<string> {
  const tag = await page.locator('meta[name="traceparent"]').getAttribute("content");

  return tag?.split("-")[1] ?? "";
}

test("the page, its API calls, and the server's spans share one trace", async ({ page }) => {
  await page.goto("/notes");
  const traceId = await getTraceId(page);

  await expect(async () => {
    const spans = (await readCollector()).spans.filter((span) => span.traceId === traceId);
    const notes = spans.find(({ name }) => name === "page /notes");
    const calls = spans.filter(({ parentSpanId }) => parentSpanId === notes?.spanId);
    const callIds = new Set(calls.map(({ spanId }) => spanId));
    const handled = spans.filter(({ parentSpanId }) => callIds.has(parentSpanId ?? ""));

    expect(notes?.service).toBe("airway-web");
    expect(handled.map(({ service, name }) => `${String(service)}: ${name}`)).toContain(
      "airway: GET /trpc/*",
    );
  }).toPass({ timeout: 15_000 });
});

test("an error that a page shows is recorded once", async ({ page }) => {
  // The app doesn't retry a 403, so the page shows the error immediately.
  await page.route("**/trpc/**", async (route) => {
    await route.fulfill({ status: 403, json: { error: "telemetry-test" } });
  });
  const before = (await readCollector()).logs.length;
  await page.goto("/notes");
  await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();

  const readExceptions = async (): Promise<Received["logs"]> =>
    (await readCollector()).logs.slice(before).filter(({ eventName }) => eventName === "exception");

  await expect(async () => {
    expect(await readExceptions()).toHaveLength(1);
  }).toPass({ timeout: 15_000 });
  // The SDK exports logs once a second, so a duplicate report would arrive during this wait.
  await page.waitForTimeout(1500);
  expect(await readExceptions()).toHaveLength(1);
});
