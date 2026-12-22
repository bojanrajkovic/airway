import { describe, expect, it } from "vitest";
import { settleAll } from "../src/promises.ts";

describe("settleAll", () => {
  it("returns every value in order", async () => {
    const slow = Promise.withResolvers<number>();
    const all = settleAll([slow.promise, Promise.resolve(2)]);
    slow.resolve(1);

    expect(await all).toEqual([1, 2]);
  });

  it("waits for a slow promise after another promise rejects", async () => {
    const slow = Promise.withResolvers<number>();
    let settled = false;
    const all = settleAll([Promise.reject(new Error("first")), slow.promise]).finally(() => {
      settled = true;
    });
    const rejects = expect(all).rejects.toThrow("first");

    await new Promise(setImmediate);
    expect(settled).toBe(false);

    slow.resolve(1);
    await rejects;
  });

  it("throws the reason of the first rejected promise in the array when a later promise rejects sooner", async () => {
    const early = Promise.withResolvers<number>();
    const all = settleAll([early.promise, Promise.reject(new Error("second"))]);
    const rejects = expect(all).rejects.toThrow("first");

    await new Promise(setImmediate);
    early.reject(new Error("first"));

    await rejects;
  });
});
