import type { SettingChange } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { buildTrendMarkers, type MarkedNote } from "../../src/trends/markers.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

const change = (overrides: Partial<SettingChange>): SettingChange => ({
  night: date("2030-01-05"),
  setting: "EPR",
  oldValue: 3,
  newValue: 2,
  ...overrides,
});

const note = (overrides: Partial<MarkedNote>): MarkedNote => ({
  firstNight: date("2030-01-10"),
  body: "Sam fitted a new cushion",
  ...overrides,
});

describe("buildTrendMarkers", () => {
  it("draws a settings change as a diamond labeled with the setting and both values", () => {
    expect(buildTrendMarkers([change({})], [])).toEqual([
      { kind: "settings", night: date("2030-01-05"), label: "EPR 3 → 2" },
    ]);
  });

  it("writes a missing setting value as an en dash", () => {
    expect(buildTrendMarkers([change({ oldValue: null })], [])[0]?.label).toBe("EPR – → 2");
  });

  it('labels a machine change "Machine changed"', () => {
    const machine = change({ setting: "machine", oldValue: null, newValue: null });

    expect(buildTrendMarkers([machine], [])[0]?.label).toBe("Machine changed");
  });

  it("draws a note as a triangle on the night the note starts", () => {
    expect(buildTrendMarkers([], [note({})])).toEqual([
      {
        kind: "note",
        night: date("2030-01-10"),
        label: "Sam fitted a new cushion",
      },
    ]);
  });

  it("labels a note with the first line of its text", () => {
    const [marker] = buildTrendMarkers(
      [],
      [note({ body: "Robin had a cold\nSlept badly all week" })],
    );

    expect(marker?.label).toBe("Robin had a cold");
  });

  it("shortens a long first line to 60 characters with an ellipsis", () => {
    const [marker] = buildTrendMarkers([], [note({ body: "a".repeat(100) })]);

    expect(marker?.label).toBe(`${"a".repeat(59)}…`);
  });
});
