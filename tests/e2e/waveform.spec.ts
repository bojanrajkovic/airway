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

test("a night that airway hasn't imported shows the not-found panel", async ({ page }) => {
  await page.goto(noonToNoon(Temporal.PlainDate.from("2019-01-01")));

  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
