import { EventType } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import { bandLabel, bandSpan } from "../../src/waveform/eventBand.ts";

describe("bandSpan", () => {
  it("covers an event from its start to its end", () => {
    expect(bandSpan(100, 160, 1000)).toStrictEqual({ x: 100, width: 60 });
  });

  it("covers only the part of an event that is inside the plot", () => {
    expect(bandSpan(-40, 160, 1000)).toStrictEqual({ x: 0, width: 160 });
    expect(bandSpan(900, 1200, 1000)).toStrictEqual({ x: 900, width: 100 });
    expect(bandSpan(-40, 1200, 1000)).toStrictEqual({ x: 0, width: 1000 });
  });

  it("is 2 pixels wide for an event that is shorter than 2 pixels", () => {
    expect(bandSpan(100, 100, 1000)).toStrictEqual({ x: 100, width: 2 });
    expect(bandSpan(100, 100.5, 1000)).toStrictEqual({ x: 100, width: 2 });
  });

  it("stays inside the plot for a short event at the plot's right edge", () => {
    expect(bandSpan(999.5, 1000, 1000)).toStrictEqual({ x: 998, width: 2 });
  });

  it("is 2 pixels wide for an event that ends at the plot's left edge", () => {
    expect(bandSpan(-30, 0, 1000)).toStrictEqual({ x: 0, width: 2 });
  });
});

describe("bandLabel", () => {
  // Each character is 6 pixels wide, and a label needs 3 pixels on each side.
  const measure = (text: string): number => text.length * 6;

  it("is the type's name when the name fits", () => {
    expect(bandLabel(EventType.Hypopnea, 54, measure)).toBe("Hypopnea");
    expect(bandLabel(EventType.ObstructiveApnea, 108, measure)).toBe("Obstructive apnea");
  });

  it("is the type's abbreviation when only the abbreviation fits", () => {
    expect(bandLabel(EventType.Hypopnea, 53, measure)).toBe("H");
    expect(bandLabel(EventType.ObstructiveApnea, 107, measure)).toBe("OA");
    expect(bandLabel(EventType.CentralApnea, 18, measure)).toBe("CA");
    expect(bandLabel(EventType.UnclassifiedApnea, 18, measure)).toBe("UA");
  });

  it("is empty when the abbreviation doesn't fit", () => {
    expect(bandLabel(EventType.ObstructiveApnea, 17, measure)).toBe("");
    expect(bandLabel(EventType.Hypopnea, 2, measure)).toBe("");
  });

  it("is the name when the name fits, or else empty, for a type without an abbreviation", () => {
    expect(bandLabel(EventType.Arousal, 48, measure)).toBe("Arousal");
    expect(bandLabel(EventType.Arousal, 47, measure)).toBe("");
  });
});
