import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderHook, type RenderHookResult } from "vitest-browser-react";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { useLiveWindow, type LiveWindow } from "../../src/waveform/useLiveWindow.ts";
import { stretch } from "../support/waveform.ts";

const RANGE = stretch("03:12:00", "03:17:00");
const EXTENT = stretch("00:40:00", "06:50:00");
const onSettle = vi.fn<(window: TimeRange) => void>();

type Hook = RenderHookResult<LiveWindow, TimeRange>;

// `renderHook` calls the hook without a range on the first render.
const renderLiveWindow = async (): Promise<Hook> =>
  await renderHook((range: TimeRange = RANGE) => useLiveWindow(range, EXTENT, onSettle));

/** Moves the fake clock forward by `ms` milliseconds and renders the state that the timers set. */
const wait = async ({ act }: Hook, ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onSettle.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

it("shows the address's stretch until the reader moves the window", async () => {
  const { result } = await renderLiveWindow();

  expect(result.current[0]).toEqual(RANGE);
});

it("shows a moved window at once, then rounds it to whole seconds and reports it after 200 ms", async () => {
  const hook = await renderLiveWindow();
  const { result, act } = hook;

  await act(() => {
    result.current[1](stretch("03:13:00.4", "03:18:00.4"));
  });

  expect(result.current[0]).toEqual(stretch("03:13:00.4", "03:18:00.4"));
  expect(onSettle).not.toHaveBeenCalled();

  await wait(hook, 200);

  expect(result.current[0]).toEqual(stretch("03:13:00", "03:18:00"));
  expect(onSettle.mock.calls).toEqual([[stretch("03:13:00", "03:18:00")]]);
});

it("reports only the last of several windows that are less than 200 ms apart", async () => {
  const hook = await renderLiveWindow();
  const { result, act } = hook;

  await act(() => {
    result.current[1](stretch("03:13:00", "03:18:00"));
  });
  await wait(hook, 150);
  await act(() => {
    result.current[1](stretch("03:14:00", "03:19:00"));
  });
  await wait(hook, 150);

  expect(onSettle).not.toHaveBeenCalled();

  await wait(hook, 50);

  expect(onSettle.mock.calls).toEqual([[stretch("03:14:00", "03:19:00")]]);
});

it("still shows a moving window when the address changes to an earlier settled window", async () => {
  const hook = await renderLiveWindow();
  const { result, act, rerender } = hook;

  await act(() => {
    result.current[1](stretch("03:13:00", "03:18:00"));
  });
  await wait(hook, 200);
  await act(() => {
    result.current[1](stretch("03:14:00", "03:19:00"));
  });
  await rerender(stretch("03:13:00", "03:18:00"));

  expect(result.current[0]).toEqual(stretch("03:14:00", "03:19:00"));

  await wait(hook, 200);

  expect(result.current[0]).toEqual(stretch("03:14:00", "03:19:00"));
});

it("shows the address's new stretch in place of a settled window", async () => {
  const hook = await renderLiveWindow();
  const { result, act, rerender } = hook;

  await act(() => {
    result.current[1](stretch("03:13:00", "03:18:00"));
  });
  await wait(hook, 200);
  await rerender(stretch("04:00:00", "04:05:00"));

  expect(result.current[0]).toEqual(stretch("04:00:00", "04:05:00"));
});
