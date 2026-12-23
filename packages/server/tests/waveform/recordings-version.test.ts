import { describe, expect, it } from "vitest";
import { computeRecordingsVersion } from "../../src/waveform/waveform-service.ts";

const BRP = { path: "DATALOG/20300107/20300107_221500_BRP.edf", sha256: "a1".repeat(32) };
const PLD = { path: "DATALOG/20300107/20300107_221500_PLD.edf", sha256: "b2".repeat(32) };

describe("computeRecordingsVersion", () => {
  it("returns the same version for the same files", () => {
    expect(computeRecordingsVersion([BRP, PLD])).toBe(
      computeRecordingsVersion([{ ...BRP }, { ...PLD }]),
    );
  });

  it.each([
    ["a file's SHA-256 differs", [BRP, { ...PLD, sha256: "c3".repeat(32) }]],
    ["a file's path differs", [BRP, { ...PLD, path: PLD.path.replace("2215", "2216") }]],
    ["the night has one file fewer", [BRP]],
  ])("returns another version when %s", (_case, files) => {
    expect(computeRecordingsVersion(files)).not.toBe(computeRecordingsVersion([BRP, PLD]));
  });
});
