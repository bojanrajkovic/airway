import { describe, expect, it } from "vitest";
import { AIRSENSE, NightFileType, getNightFileType, getStep } from "../src/airsense.ts";

describe("AIRSENSE", () => {
  it("lists STR.edf's 81 signals", () => {
    expect(AIRSENSE.str.signals).toHaveLength(81);
  });

  it.each([
    ["Flow.40ms", AIRSENSE.brp, 0.002],
    ["Press.40ms", AIRSENSE.brp, 0.02],
    ["Leak.2s", AIRSENSE.pld, 0.02],
    ["AHI", AIRSENSE.str, 0.1],
    ["S.EPR.Level", AIRSENSE.str, 0.02],
  ])("%s has a step of %s", (label, file, expected) => {
    const signal = file.signals.find((s) => s.label === label);

    expect(signal === undefined ? Number.NaN : getStep(signal)).toBeCloseTo(expected, 9);
  });
});

describe("getNightFileType", () => {
  it.each([
    ["20300107_213412_BRP.edf", { type: NightFileType.Brp, crc: false }],
    ["20300107_213413_PLD.crc", { type: NightFileType.Pld, crc: true }],
    ["20300107_213413_SAD.edf", { type: NightFileType.Sad, crc: false }],
    ["20300107_213412_EVE.crc", { type: NightFileType.Eve, crc: true }],
    ["20300107_213412_CSL.edf", { type: NightFileType.Csl, crc: false }],
  ])("reads the type of %s and whether it's a .crc file", (name, expected) => {
    expect(getNightFileType(name)).toEqual(expected);
  });

  it.each(["STR.edf", "Identification.crc", "20300107_213412_BRP.txt", "notes_BRP.edf.bak"])(
    "returns undefined for %s",
    (name) => {
      expect(getNightFileType(name)).toBeUndefined();
    },
  );
});
