import { generateSyntheticNights } from "@airway/synthetic/model";
import { withClient } from "@airway/testing/database";
import { expect, test } from "./fixtures.ts";
import { DATABASE_URL_VARIABLE, syntheticOptions } from "./server.ts";

const { nights } = generateSyntheticNights(syntheticOptions());
const seconds = (from: Temporal.Instant, to: Temporal.Instant): number =>
  from.until(to).total("seconds");
const link = (night: Temporal.PlainDate, from: Temporal.Instant, to: Temporal.Instant): string =>
  `/waveform/${night.toString()}/${from.toString()}/${to.toString()}`;

/** Returns the link for the whole of `night`, from noon to noon in the server's home zone. */
function noonToNoon(night: Temporal.PlainDate): string {
  const noon = night.toZonedDateTime({ timeZone: "America/Chicago", plainTime: "12:00" });

  return link(night, noon.toInstant(), noon.add({ days: 1 }).toInstant());
}

test("a noon-to-noon link opens at the stretch from the night's first recording to its last", async ({
  page,
}) => {
  const night = nights.find(({ segments }) => segments.length > 0)?.night;
  expect(night).toBeDefined();

  if (night === undefined) {
    return;
  }

  const wholeDay = noonToNoon(night);
  const loaded = page.waitForResponse(
    (response) => response.url().includes("/recordings/") && response.ok(),
  );
  await page.goto(wholeDay);

  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  await loaded;
  await expect(
    page
      .getByRole("region", { name: "Signals" })
      .getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v }),
  ).toBeVisible();
  // Both of the address's times moved inside the night, and they're whole seconds.
  await expect(page).not.toHaveURL(wholeDay);
  await expect(page).toHaveURL(
    new RegExp(`/waveform/${night.toString()}/[^\\/]+:\\d\\dZ/[^\\/]+:\\d\\dZ$`, "v"),
  );
});

test("the viewer marks the time without a recording for a stretch across two recordings", async ({
  page,
}) => {
  // Finds two consecutive recordings of one night that are more than two minutes apart.
  const [night, before, after] = nights.flatMap(({ night: date, segments }) =>
    segments.flatMap((segment, i): [Temporal.PlainDate, Temporal.Instant, Temporal.Instant][] => {
      const next = segments[i + 1];

      return next !== undefined && seconds(segment.end, next.start) > 120
        ? [[date, segment.end, next.start]]
        : [];
    }),
  )[0] ?? [undefined, undefined, undefined];
  expect(night).toBeDefined();

  if (night === undefined) {
    return;
  }

  await page.goto(link(night, before.subtract({ minutes: 5 }), after.add({ minutes: 5 })));

  await expect(page.getByText("No recording", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v }),
  ).toBeVisible();
});

/**
 * Returns the link for a five-minute stretch that starts two minutes into the first recording
 * that is longer than ten minutes.
 */
function fiveMinuteLink(): string {
  const [recording] = nights.flatMap(({ night, segments }) =>
    segments.flatMap((segment) =>
      seconds(segment.start, segment.end) > 600 ? [{ night, start: segment.start }] : [],
    ),
  );

  if (recording === undefined) {
    throw new Error("The synthetic nights have no recording that is longer than ten minutes.");
  }

  const { night, start } = recording;

  return link(night, start.add({ minutes: 2 }), start.add({ minutes: 7 }));
}

test("turning the wheel over the lanes zooms in and changes the address", async ({ page }) => {
  const fiveMinutes = fiveMinuteLink();
  const chart = page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v });
  await page.goto(fiveMinutes);
  await expect(chart).toBeVisible();

  await chart.hover();
  await page.mouse.wheel(0, -300);

  await expect(page).not.toHaveURL(fiveMinutes);

  const [from, to] = new URL(page.url()).pathname.split("/").slice(-2);
  const length = seconds(Temporal.Instant.from(from ?? ""), Temporal.Instant.from(to ?? ""));

  // Three notches of the wheel multiply the window's length by e^-0.6.
  expect(length).toBe(Math.round(300 * Math.exp(-0.6)));
  await expect(chart).toBeVisible();
});

test("a pan requests no recordings once the night has loaded", async ({ page }) => {
  const fiveMinutes = fiveMinuteLink();
  const chart = page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v });
  await page.goto(fiveMinutes);
  await expect(chart).toBeVisible();

  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/recordings/")) {
      requests.push(request.url());
    }
  });

  // Pans a few pixels every 50 ms. The address changes 200 ms after the last move.
  await chart.hover();
  for (let move = 0; move < 12; move++) {
    await page.mouse.wheel(10, 0);
    await page.waitForTimeout(50);
  }

  await expect(page).not.toHaveURL(fiveMinutes);
  await expect(chart).toBeVisible();
  expect(requests).toEqual([]);
});

test("Next event moves the stretch to a later event on each press and keeps its length", async ({
  page,
}) => {
  const night = nights.find(({ events }) => events.length >= 3);
  expect(night).toBeDefined();

  if (night === undefined) {
    return;
  }

  // The stretch ends at the night's first event, so every event is after the stretch's middle.
  const first = night.events.reduce((a, b) => (Temporal.Instant.compare(a.at, b.at) <= 0 ? a : b));
  const end = first.at.round({ smallestUnit: "second", roundingMode: "floor" });
  const start = link(night.night, end.subtract({ minutes: 5 }), end);
  const next = page.getByRole("button", { name: "Next event" });
  const addresses = [start];
  await page.goto(start);

  for (let press = 0; press < 3; press++) {
    await next.click();
    // The address changes 200 ms after the press, to a stretch around a later event.
    await expect(page).not.toHaveURL(addresses.at(-1) ?? start);
    addresses.push(new URL(page.url()).pathname);
  }

  const stretches = addresses.map((address) => {
    const [from, to] = address.split("/").slice(-2);

    return { from: Temporal.Instant.from(from ?? ""), to: Temporal.Instant.from(to ?? "") };
  });

  expect(stretches.map(({ from, to }) => seconds(from, to))).toEqual([300, 300, 300, 300]);
  expect(
    stretches.slice(1).map(({ from }, i) => seconds(stretches[i]?.from ?? from, from) > 0),
  ).toEqual([true, true, true]);
});

test("Add note opens the new note form with the night and the stretch filled in", async ({
  page,
}) => {
  const fiveMinutes = fiveMinuteLink();
  const [night, from, to] = fiveMinutes.split("/").slice(-3);
  await page.goto(fiveMinutes);
  await expect(
    page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Add note" }).click();

  await expect(
    page.getByText("The waveform viewer filled in the night and the time range."),
  ).toBeVisible();

  const { pathname, searchParams } = new URL(page.url());

  expect(pathname).toBe("/notes/new");
  expect(Object.fromEntries(searchParams)).toEqual({ night, from, to });
});

test("a mouse drag across the lanes selects a time range, and Add note for selection opens the new note form with that time range filled in", async ({
  page,
}) => {
  const fiveMinutes = fiveMinuteLink();
  const [night, from] = fiveMinutes.split("/").slice(-3);
  const chart = page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v });
  await page.goto(fiveMinutes);
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();

  if (box === null || from === undefined) {
    throw new Error("The chart has no box, or the link has no start time.");
  }

  // The stretch is 300 s long, so the drag runs from 60 s to 180 s after the stretch's start.
  await page.mouse.move(box.x + box.width * 0.2, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + 100, { steps: 5 });
  await page.mouse.up();

  await expect(page.getByText(/^Selected .+ · 120 s · Esc clears the selection$/v)).toBeVisible();

  await page.getByRole("link", { name: "Add note for selection" }).click();

  await expect(
    page.getByText("The waveform viewer filled in the night and the time range."),
  ).toBeVisible();

  const start = Temporal.Instant.from(from);

  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    night,
    from: start.add({ seconds: 60 }).toString(),
    to: start.add({ seconds: 180 }).toString(),
  });
});

test("a night that airway hasn't imported shows the not-found panel", async ({ page }) => {
  await page.goto(noonToNoon(Temporal.PlainDate.from("2019-01-01")));

  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test("the viewer marks a disconnection and the excluded event", async ({ page }) => {
  const [excluded] = await withClient(
    process.env[DATABASE_URL_VARIABLE] ?? "",
    async (client) =>
      (
        await client.query<{ night: string; from: string; to: string }>(
          `select night::text,
             to_char((e.ts - interval '1 minute') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as from,
             to_char((e.ts + interval '1 minute') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as to
           from derived.events e
           join derived.disconnections d using (night)
           where e.excluded_by is not null and e.ts between d.ts and d.ended_at
           order by e.ts limit 1`,
        )
      ).rows,
  );
  expect(excluded).toBeDefined();
  await page.goto(
    `/waveform/${String(excluded?.night)}/${String(excluded?.from)}/${String(excluded?.to)}`,
  );

  await expect(page.getByRole("region", { name: "Signals" })).toContainText("Hose disconnected");
  await expect(page.getByRole("region", { name: "Events in view" })).toContainText(
    "hose disconnected",
  );
});
