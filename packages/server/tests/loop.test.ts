import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Loop, type Next } from "../src/loop.ts";

const second = Temporal.Duration.from({ seconds: 1 });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Loop", () => {
  it("runs the first pass on the next timer tick after start", async () => {
    const pass = vi.fn(async (): Promise<Next> => await Promise.resolve("stop"));
    const loop = new Loop(pass, () => "stop");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(pass).not.toHaveBeenCalled();

    loop.start();
    expect(pass).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(1);
  });

  it("waits for the duration that the pass returns before the next pass", async () => {
    const pass = vi.fn(async (): Promise<Next> => await Promise.resolve(second));
    const loop = new Loop(pass, () => "stop");

    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(pass).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(pass).toHaveBeenCalledTimes(2);

    await loop[Symbol.asyncDispose]();
  });

  it("starts the next pass only after the pass in flight resolves", async () => {
    const first = Promise.withResolvers<Next>();
    const pass = vi
      .fn<() => Promise<Next>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue("stop");
    const loop = new Loop(pass, () => "stop");

    loop.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pass).toHaveBeenCalledTimes(1);

    first.resolve(Temporal.Duration.from({ seconds: 0 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(2);
  });

  it("stops after a pass returns stop", async () => {
    const pass = vi.fn(async (): Promise<Next> => await Promise.resolve("stop"));
    const loop = new Loop(pass, () => second);

    loop.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pass).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("calls onThrow with the rejection and waits for the duration that onThrow returns", async () => {
    const error = new Error("pass failed");
    const pass = vi
      .fn<() => Promise<Next>>()
      .mockRejectedValueOnce(error)
      .mockResolvedValue("stop");
    const onThrow = vi.fn((): Next => second);
    const loop = new Loop(pass, onThrow);

    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onThrow).toHaveBeenCalledWith(error);

    await vi.advanceTimersByTimeAsync(999);
    expect(pass).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(pass).toHaveBeenCalledTimes(2);
  });

  it("calls onThrow when a pass throws before it returns a promise", async () => {
    const error = new Error("pass failed");
    const onThrow = vi.fn((): Next => "stop");
    const loop = new Loop(() => {
      throw error;
    }, onThrow);

    loop.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(onThrow).toHaveBeenCalledWith(error);
  });

  it("stops after a pass rejects when onThrow returns stop", async () => {
    const pass = vi.fn(async (): Promise<Next> => await Promise.reject(new Error("pass failed")));
    const loop = new Loop(pass, () => "stop");

    loop.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pass).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the next pass on dispose", async () => {
    const pass = vi.fn(async (): Promise<Next> => await Promise.resolve(second));
    const loop = new Loop(pass, () => "stop");

    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    await loop[Symbol.asyncDispose]();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pass).toHaveBeenCalledTimes(1);
  });

  it("waits for the pass in flight on dispose, then stops", async () => {
    const inFlight = Promise.withResolvers<Next>();
    const pass = vi.fn<() => Promise<Next>>().mockReturnValue(inFlight.promise);
    const loop = new Loop(pass, () => "stop");

    loop.start();
    await vi.advanceTimersByTimeAsync(0);

    let disposed = false;
    const disposing = loop[Symbol.asyncDispose]().then(() => {
      disposed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(disposed).toBe(false);

    inFlight.resolve(second);
    await disposing;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pass).toHaveBeenCalledTimes(1);
  });
});
