import { WaveformWindow } from "@airway/contract/api/waveform";
import { transformer } from "@airway/contract/transformer";
import { QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { renderHook } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { waveformQueries } from "../../src/waveform/queries.ts";
import { useWindowQuery } from "../../src/waveform/useWindowQuery.ts";
import { OVERVIEW, stretch, windowData } from "../support/waveform.ts";

const RANGE = stretch("03:12:00", "03:17:00");
const EXTENT = stretch("00:40:00", "06:50:00");
const WIDTH = 800;

/**
 * Resolves to:
 *
 * - `asked`: the window of each request that the hook has sent, in order
 * - `askedAt`: the time of each request, in milliseconds on the page's clock
 * - `answer`: responds to the oldest request that is still waiting
 * - `show`: renders the hook again with another window
 */
type Rendered = {
  asked: TimeRange[];
  askedAt: number[];
  answer: () => void;
  show: (window: TimeRange) => Promise<void>;
};

type BatchInput = Record<string, Parameters<typeof transformer.deserialize>[0]>;

/** Renders the hook for `RANGE` with a `fetch` that stands in for the server. */
async function renderWindowQuery(): Promise<Rendered> {
  const asked: TimeRange[] = [];
  const askedAt: number[] = [];
  const waiting: (() => void)[] = [];
  const api = createApi(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input, "http://airway.test");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tRPC sends a batch's inputs as JSON in the address
    const inputs = JSON.parse(url.searchParams.get("input") ?? "{}") as BatchInput;
    const { from, to, buckets } = WaveformWindow.parse(
      transformer.deserialize(Object.values(inputs)[0] ?? { json: null }),
    );

    asked.push({ from, to });
    askedAt.push(performance.now());
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });

    return Response.json([
      { result: { data: transformer.serialize(windowData({ from, to }, buckets)) } },
    ]);
  });
  const queries = waveformQueries(api.trpc);
  // `renderHook` passes no props on the first render, so `shown` defaults to `RANGE`.
  const { rerender } = await renderHook(
    (shown: TimeRange = RANGE) =>
      useWindowQuery(queries, { night: OVERVIEW.night, ...shown }, EXTENT, WIDTH),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={api.queryClient}>{children}</QueryClientProvider>
      ),
    },
  );

  return {
    asked,
    askedAt,
    answer: () => {
      waiting.shift()?.();
    },
    show: async (window) => {
      await rerender(window);
    },
  };
}

it("waits for the request in flight, then requests the latest window, rounded to whole seconds", async () => {
  const { asked, answer, show } = await renderWindowQuery();

  await expect.poll(() => asked).toHaveLength(1);
  await show(stretch("03:12:20", "03:17:20"));
  await show(stretch("03:12:40.4", "03:17:40.4"));

  expect(asked).toHaveLength(1);

  answer();

  await expect.poll(() => asked).toEqual([RANGE, stretch("03:12:40", "03:17:40")]);
});

it("sends requests at least 100 ms apart", async () => {
  const { asked, askedAt, answer, show } = await renderWindowQuery();

  await expect.poll(() => asked).toHaveLength(1);
  answer();
  await show(stretch("03:12:20", "03:17:20"));
  await expect.poll(() => asked).toHaveLength(2);
  answer();
  await show(stretch("03:12:40", "03:17:40"));
  await expect.poll(() => asked).toHaveLength(3);

  const [, second = 0, third = 0] = askedAt;

  // A browser's timer can fire a millisecond early.
  expect(third - second).toBeGreaterThanOrEqual(99);
});
