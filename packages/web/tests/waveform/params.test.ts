import { waveformLink } from "@airway/contract/api/waveform";
import { describe, expect, it } from "vitest";
import { parseWaveformParams } from "../../src/waveform/params.ts";

const RANGE = {
  night: Temporal.PlainDate.from("2030-01-07"),
  from: Temporal.Instant.from("2030-01-08T08:12:00Z"),
  to: Temporal.Instant.from("2030-01-08T08:17:00Z"),
};
const PARAMS = { night: "2030-01-07", from: "2030-01-08T08:12:00Z", to: "2030-01-08T08:17:00Z" };

describe("parseWaveformParams", () => {
  it("parses the path that waveformLink builds", () => {
    const [, , night = "", from = "", to = ""] = waveformLink(RANGE).split("/");

    expect(parseWaveformParams({ night, from, to })._unsafeUnwrap()).toEqual(RANGE);
  });

  it("parses a time with an offset and a fraction of a second", () => {
    const parsed = parseWaveformParams({ ...PARAMS, from: "2030-01-08T02:12:00.5-06:00" });

    expect(parsed._unsafeUnwrap().from).toEqual(Temporal.Instant.from("2030-01-08T08:12:00.5Z"));
  });

  it.each([
    ["a night that isn't a date", { ...PARAMS, night: "last-night" }],
    ["a time that isn't an instant", { ...PARAMS, from: "03:12" }],
    ["a time without an offset", { ...PARAMS, to: "2030-01-08T08:17:00" }],
    ["a range that ends when it starts", { ...PARAMS, to: PARAMS.from }],
    ["a range that ends before it starts", { ...PARAMS, from: PARAMS.to, to: PARAMS.from }],
  ])("rejects %s", (_, params) => {
    expect(parseWaveformParams(params).isErr()).toBe(true);
  });
});
