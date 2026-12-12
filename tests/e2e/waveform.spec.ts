import { syntheticNights } from "@airway/synthetic/model";
import { expect, test } from "./fixtures.ts";
import { syntheticOptions } from "./server.ts";

const { nights } = syntheticNights(syntheticOptions())._unsafeUnwrap();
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
    (response) => response.url().includes("waveform.window") && response.ok(),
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

test("the viewer lists the time without a recording for a stretch across two recordings", async ({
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

  await expect(page.getByText(/^No recording \d/v)).toBeVisible();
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

test("turning the wheel over the lanes zooms in, changes the address, and fetches the new stretch's window", async ({
  page,
}) => {
  const fiveMinutes = fiveMinuteLink();
  const chart = page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v });
  await page.goto(fiveMinutes);
  await expect(chart).toBeVisible();

  const zoomed = page.waitForResponse(
    (response) => response.url().includes("waveform.window") && response.ok(),
  );
  await chart.hover();
  await page.mouse.wheel(0, -300);

  await expect(page).not.toHaveURL(fiveMinutes);
  await zoomed;

  const [from, to] = new URL(page.url()).pathname.split("/").slice(-2);
  const length = seconds(Temporal.Instant.from(from ?? ""), Temporal.Instant.from(to ?? ""));

  // Three notches of the wheel multiply the window's length by e^-0.6.
  expect(length).toBe(Math.round(300 * Math.exp(-0.6)));
  await expect(chart).toBeVisible();
});

test("a pan that keeps going fetches the moved window before the address changes", async ({
  page,
}) => {
  const fiveMinutes = fiveMinuteLink();
  const chart = page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v });
  await page.goto(fiveMinutes);
  await expect(chart).toBeVisible();

  // Records the page's path at the moment each later window arrives.
  const paths: string[] = [];
  page.on("response", (response) => {
    if (response.url().includes("waveform.window")) {
      paths.push(new URL(page.url()).pathname);
    }
  });

  // Pans a few pixels every 50 ms. The address changes 200 ms after the last move.
  await chart.hover();
  for (let move = 0; move < 12; move++) {
    await page.mouse.wheel(10, 0);
    await page.waitForTimeout(50);
  }

  await expect.poll(() => paths[0]).toBe(fiveMinutes);
});

test("a night that airway hasn't imported shows the not-found panel", async ({ page }) => {
  await page.goto(noonToNoon(Temporal.PlainDate.from("2019-01-01")));

  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
