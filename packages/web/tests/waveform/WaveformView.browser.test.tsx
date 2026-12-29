import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render, type RenderResult } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { WaveformView, type WaveformViewProps } from "../../src/waveform/WaveformView.tsx";
import "../../src/styles/base.css";
import { HttpError } from "../../src/api/errors.ts";
import { DISCONNECTED, OVERVIEW, stretch, windowData } from "../support/waveform.ts";

const RANGE = stretch("03:12:00", "03:17:00");
// Matches the chart for any stretch.
const CHART = { name: "Flow, pressure, leak, and flow limitation", exact: false };

// Each test starts on a page narrower than 1024 px, so the viewer renders its narrow layout.
beforeEach(async () => {
  await page.viewport(414, 896);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// The viewer's "Add note" link needs a router, so `renderView` renders the viewer as a router's
// root route.
async function renderView(props: Partial<WaveformViewProps> = {}): Promise<RenderResult> {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <HomeZoneProvider value="America/New_York">
          <WaveformView
            overview={OVERVIEW}
            range={RANGE}
            settled={props.range ?? RANGE}
            signals={{ data: windowData(RANGE), error: null, isFetching: false }}
            onRetry={() => undefined}
            onMove={() => undefined}
            {...props}
          />
        </HomeZoneProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/waveform"] }),
  });

  return await render(<RouterProvider router={router} />);
}

/** Returns the address that the "Add note" or "Add note for selection" link opens. */
function addNoteUrl(screen: RenderResult): URL {
  const link = screen.getByRole("link", { name: "Add note", exact: false }).element();

  return new URL(link instanceof HTMLAnchorElement ? link.href : "");
}

/** Returns the `signals` prop for a night whose recordings failed to load with HTTP status `status`. */
const failed = (status: number): WaveformViewProps["signals"] => ({
  data: undefined,
  error: new HttpError(status, `HTTP ${status.toString()}`),
  isFetching: false,
});

it("shows the night, the session, and the stretch's times in the home zone", async () => {
  const screen = await renderView();

  await expect
    .element(screen.getByRole("heading", { level: 1 }))
    .toHaveTextContent("Mon, Jan 7 → Tue, Jan 8");
  await expect.element(screen.getByText("Session 2 · 3:12:00 AM – 3:17:00 AM EST")).toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Signals" })).toBeInTheDocument();
  await expect.element(screen.getByText(/No recording/v)).not.toBeInTheDocument();
});

it("copies the address of the night and the stretch", async () => {
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await renderView();

  await screen.getByRole("button", { name: "Copy link" }).click();

  await expect.element(screen.getByText("Link copied")).toBeVisible();
  expect(write.mock.calls).toStrictEqual([
    [`${window.location.origin}/waveform/2030-01-07/2030-01-08T08:12:00Z/2030-01-08T08:17:00Z`],
  ]);
});

it("labels the part of the stretch that no recording covers", async () => {
  const range = stretch("03:40:00", "04:10:00");
  const screen = await renderView({
    range,
    signals: { data: windowData(range), error: null, isFetching: false },
  });

  await expect.element(screen.getByText("No recording", { exact: true })).toBeVisible();
});

it("labels a disconnection that's wide enough for its label", async () => {
  const screen = await renderView({
    overview: DISCONNECTED,
    range: stretch("03:13:00", "03:14:00"),
  });

  await expect.element(screen.getByText("Hose disconnected", { exact: true })).toBeVisible();
});

it("hides a disconnection's label when the disconnection is too narrow for it", async () => {
  const screen = await renderView({
    overview: DISCONNECTED,
    range: stretch("03:00:00", "03:30:00"),
  });

  await expect.element(screen.getByText("Hose disconnected", { exact: true })).not.toBeVisible();
});

it("draws the window's lanes for the stretch", async () => {
  const screen = await renderView();

  await expect
    .element(
      screen.getByRole("img", {
        name: "Flow, pressure, leak, and flow limitation, 3:12:00 AM – 3:17:00 AM EST",
      }),
    )
    .toBeVisible();
});

it("shows a busy region in place of the lanes until the night's recordings arrive", async () => {
  const screen = await renderView({
    signals: { data: undefined, error: null, isFetching: true },
  });
  const signals = screen.getByRole("region", { name: "Signals" });

  await expect.element(signals).toBeInTheDocument();
  expect(signals.element().querySelector("[aria-busy='true']")).not.toBeNull();
  await expect.element(screen.getByRole("img", CHART)).not.toBeInTheDocument();
});

it("shows a failed load's error in place of the lanes, and Retry loads the recordings again", async () => {
  const onRetry = vi.fn<() => void>();
  const screen = await renderView({ signals: failed(500), onRetry });

  await expect
    .element(screen.getByRole("heading", { name: "Couldn’t load the signals" }))
    .toBeVisible();
  await expect.element(screen.getByRole("alert").getByText("HTTP 500")).toBeVisible();
  await expect.element(screen.getByRole("img", CHART)).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Retry" }).click();

  expect(onRetry).toHaveBeenCalledOnce();
});

it("still renders the lanes when a load fails after the recordings have arrived", async () => {
  const screen = await renderView({
    signals: { data: windowData(RANGE), error: new HttpError(500, "HTTP 500"), isFetching: false },
  });

  await expect.element(screen.getByRole("img", CHART)).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("says that the next import reads a changed recording file again", async () => {
  const screen = await renderView({ signals: failed(412) });

  await expect
    .element(
      screen
        .getByRole("alert")
        .getByText(
          "A recording file changed after airway imported it. The next import reads it again.",
        ),
    )
    .toBeVisible();
});

it('shows "No recordings for this night" for a night without sessions or recordings', async () => {
  const screen = await renderView({ overview: { ...OVERVIEW, sessions: [], segments: [] } });

  await expect
    .element(screen.getByRole("heading", { name: "No recordings for this night" }))
    .toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Signals" })).not.toBeInTheDocument();
});

it("moves the stretch to the next event and to the previous event, and keeps its length", async () => {
  const onMove = vi.fn<(range: TimeRange) => void>();
  const screen = await renderView({ onMove });

  // The stretch's middle is at 03:14:30, between the apnea and the hypopnea.
  await screen.getByRole("button", { name: "Next event" }).click();
  await screen.getByRole("button", { name: "Previous event" }).click();

  expect(onMove.mock.calls).toStrictEqual([
    [stretch("03:13:00", "03:18:00")],
    [stretch("03:10:47", "03:15:47")],
  ]);
});

it("disables an event button when no event is on the button's side of the stretch", async () => {
  const screen = await renderView({ range: stretch("03:16:00", "03:21:00") });

  await expect.element(screen.getByRole("button", { name: "Next event" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Previous event" })).toBeEnabled();
});

it("links Add note to the new note form, with the night and the settled stretch as search params", async () => {
  // The viewer draws a stretch that is still moving. The link uses the settled stretch.
  const screen = await renderView({
    range: stretch("03:12:00.250", "03:17:00.250"),
    settled: stretch("03:13:30", "03:14:10"),
  });

  await expect.element(screen.getByRole("link", { name: "Add note" })).toBeVisible();

  const url = addNoteUrl(screen);

  expect(url.pathname).toBe("/notes/new");
  expect(Object.fromEntries(url.searchParams)).toStrictEqual({
    night: "2030-01-07",
    from: "2030-01-08T08:13:30Z",
    to: "2030-01-08T08:14:10Z",
  });
});

it("shows the settled stretch's times under Add note on a narrow page", async () => {
  const screen = await renderView({ settled: stretch("03:13:30", "03:14:10") });

  await expect
    .element(screen.getByText("Opens a note for 3:13:30 AM – 3:14:10 AM EST"))
    .toBeVisible();
});

it("shows Add note beside Copy link, without the line of times, on a page at least 1024 px wide", async () => {
  await page.viewport(1280, 800);
  const screen = await renderView();
  const addNote = screen.getByRole("link", { name: "Add note" }).element();
  const copy = screen.getByRole("button", { name: "Copy link" }).element();

  await expect.element(screen.getByRole("link", { name: "Add note" })).toBeVisible();
  expect(addNote.getBoundingClientRect().top).toBe(copy.getBoundingClientRect().top);
  await expect.element(screen.getByText(/^Opens a note for/v)).not.toBeInTheDocument();
});

it("omits the Add note link for a night without sessions or recordings", async () => {
  const screen = await renderView({ overview: { ...OVERVIEW, sessions: [], segments: [] } });

  await expect
    .element(screen.getByRole("heading", { name: "No recordings for this night" }))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Add note" })).not.toBeInTheDocument();
});

/**
 * Drags the mouse across the chart from `from` to `to`. Each is a share of the chart's width, so
 * 0.25 is a quarter of the way through the stretch.
 */
async function dragAcross(screen: RenderResult, from: number, to: number): Promise<void> {
  const chart = screen.getByRole("img", CHART);
  const { width } = chart.element().getBoundingClientRect();

  await userEvent.dragAndDrop(chart, chart, {
    sourcePosition: { x: from * width, y: 100 },
    targetPosition: { x: to * width, y: 100 },
  });
}

it("selects the time range of a mouse drag across the lanes, and Add note for selection opens a note for the selection", async () => {
  const screen = await renderView();

  await expect
    .element(screen.getByText("Drag across the signals to select a time range"))
    .toBeVisible();

  // The stretch is 300 s long, so the drag runs from 75 s to 225 s after the stretch's start.
  await dragAcross(screen, 0.25, 0.75);

  await expect
    .element(
      screen.getByText("Selected 3:13:15 AM – 3:15:45 AM EST · 150 s · Esc clears the selection"),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Add note for selection" })).toBeVisible();
  await expect
    .element(screen.getByText("Opens a note for 3:13:15 AM – 3:15:45 AM EST"))
    .toBeVisible();
  expect(Object.fromEntries(addNoteUrl(screen).searchParams)).toStrictEqual({
    night: "2030-01-07",
    from: "2030-01-08T08:13:15Z",
    to: "2030-01-08T08:15:45Z",
  });
});

it("clears the selection on Escape, and Add note opens a note for the stretch again", async () => {
  const screen = await renderView();
  await dragAcross(screen, 0.25, 0.75);
  await expect.element(screen.getByRole("link", { name: "Add note for selection" })).toBeVisible();

  await userEvent.keyboard("{Escape}");

  await expect.element(screen.getByText(/^Selected/v)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("link", { name: "Add note", exact: true })).toBeVisible();
  expect(Object.fromEntries(addNoteUrl(screen).searchParams)).toStrictEqual({
    night: "2030-01-07",
    from: "2030-01-08T08:12:00Z",
    to: "2030-01-08T08:17:00Z",
  });
});

it("clears the selection when the mouse clicks the lanes", async () => {
  const screen = await renderView();
  await dragAcross(screen, 0.25, 0.75);
  await expect.element(screen.getByText(/^Selected/v)).toBeVisible();

  await screen.getByRole("img", CHART).click();

  await expect.element(screen.getByText(/^Selected/v)).not.toBeInTheDocument();
});

it("shows the same selection after the stretch moves", async () => {
  const screen = await renderView();
  await dragAcross(screen, 0.25, 0.75);
  await expect.element(screen.getByText(/^Selected/v)).toBeVisible();

  await screen.getByRole("button", { name: "Next event" }).click();

  await expect.element(screen.getByText(/^Selected 3:13:15 AM – 3:15:45 AM EST/v)).toBeVisible();
});
