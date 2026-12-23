import { EventType } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import { fitBandLabel, getBandSpan } from "../../src/waveform/eventBand.ts";

describe("getBandSpan", () => {
  it("covers an event from its start to its end", () => {
    expect(getBandSpan(100, 160, 1000)).toStrictEqual({ x: 100, width: 60 });
  });

  it("covers only the part of an event that is inside the plot", () => {
    expect(getBandSpan(-40, 160, 1000)).toStrictEqual({ x: 0, width: 160 });
    expect(getBandSpan(900, 1200, 1000)).toStrictEqual({ x: 900, width: 100 });
    expect(getBandSpan(-40, 1200, 1000)).toStrictEqual({ x: 0, width: 1000 });
  });

  it("is 2 pixels wide for an event that is shorter than 2 pixels", () => {
    expect(getBandSpan(100, 100, 1000)).toStrictEqual({ x: 100, width: 2 });
    expect(getBandSpan(100, 100.5, 1000)).toStrictEqual({ x: 100, width: 2 });
  });

  it("stays inside the plot for a short event at the plot's right edge", () => {
    expect(getBandSpan(999.5, 1000, 1000)).toStrictEqual({ x: 998, width: 2 });
  });

  it("is 2 pixels wide for an event that ends at the plot's left edge", () => {
    expect(getBandSpan(-30, 0, 1000)).toStrictEqual({ x: 0, width: 2 });
  });
});

describe("fitBandLabel", () => {
  // Each character is 6 pixels wide, and a label needs 3 pixels on each side.
  const measure = (text: string): number => text.length * 6;

  it("is the type's name when the name fits", () => {
    expect(fitBandLabel(EventType.Hypopnea, 54, measure)).toBe("Hypopnea");
    expect(fitBandLabel(EventType.ObstructiveApnea, 108, measure)).toBe("Obstructive apnea");
  });

  it("is the type's abbreviation when only the abbreviation fits", () => {
    expect(fitBandLabel(EventType.Hypopnea, 53, measure)).toBe("H");
    expect(fitBandLabel(EventType.ObstructiveApnea, 107, measure)).toBe("OA");
    expect(fitBandLabel(EventType.CentralApnea, 18, measure)).toBe("CA");
    expect(fitBandLabel(EventType.UnclassifiedApnea, 18, measure)).toBe("UA");
  });

  it("is empty when the abbreviation doesn't fit", () => {
    expect(fitBandLabel(EventType.ObstructiveApnea, 17, measure)).toBe("");
    expect(fitBandLabel(EventType.Hypopnea, 2, measure)).toBe("");
  });

  it("is the name when the name fits, or else empty, for a type without an abbreviation", () => {
    expect(fitBandLabel(EventType.Arousal, 48, measure)).toBe("Arousal");
    expect(fitBandLabel(EventType.Arousal, 47, measure)).toBe("");
  });
});
