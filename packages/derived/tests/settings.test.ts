import { describe, expect, it } from "vitest";
import { findSettingsChanges } from "../src/settings.ts";
import type { StrDay } from "../src/str.ts";

const date = (day: number): Temporal.PlainDate =>
  Temporal.PlainDate.from("2030-01-01").add({ days: day });
const BASE = { min_pressure: 6, max_pressure: 12, epr_level: 2, ramp_time: 20 };

const used = (day: number, settings: Partial<typeof BASE> = {}): StrDay => ({
  day: date(day),
  serial: "A",
  used: true,
  maskOn: [],
  maskOff: [],
  maskEvents: 2,
  signals: {},
  settings: { ...BASE, ...settings },
});
const unused = (day: number): StrDay => ({ day: date(day), serial: "A", used: false });

describe("findSettingsChanges", () => {
  it("returns one row for each setting that changed", () => {
    const days = [
      used(0),
      used(1, { max_pressure: 14 }),
      used(2, { max_pressure: 14, ramp_time: 5 }),
    ];

    expect(findSettingsChanges(days, date(0))).toEqual([
      { night: date(1), setting: "max_pressure", old_value: 12, new_value: 14 },
      { night: date(2), setting: "ramp_time", old_value: 20, new_value: 5 },
    ]);
  });

  it("skips unused days and compares a used day with the used day before it", () => {
    const days = [used(0), unused(1), unused(2), used(3, { min_pressure: 7 })];

    expect(findSettingsChanges(days, date(0))).toEqual([
      { night: date(3), setting: "min_pressure", old_value: 6, new_value: 7 },
    ]);
  });

  it("compares the first day on or after `from` with the used day before it", () => {
    const days = [used(0), used(1, { epr_level: 3 }), used(2, { epr_level: 3 })];

    expect(findSettingsChanges(days, date(1))).toEqual([
      { night: date(1), setting: "epr_level", old_value: 2, new_value: 3 },
    ]);
  });

  it("leaves out changes made before `from`", () => {
    const days = [used(0), used(1, { epr_level: 3 }), used(2, { epr_level: 3 })];

    expect(findSettingsChanges(days, date(2))).toEqual([]);
  });

  it("returns an empty list when only one day is used", () => {
    expect(findSettingsChanges([unused(0), used(1, { max_pressure: 20 })], date(0))).toEqual([]);
  });

  it("reports a machine change, even when every setting is the same", () => {
    const days = [used(0), { ...used(1), serial: "B" }, { ...used(2), serial: "B" }];

    expect(findSettingsChanges(days, date(0))).toEqual([
      { night: date(1), setting: "machine", old_value: null, new_value: null },
    ]);
  });

  it("reports a machine change and each setting that changed", () => {
    const days = [used(0), { ...used(1, { max_pressure: 14 }), serial: "B" }];

    expect(findSettingsChanges(days, date(0))).toEqual([
      { night: date(1), setting: "machine", old_value: null, new_value: null },
      { night: date(1), setting: "max_pressure", old_value: 12, new_value: 14 },
    ]);
  });

  it("reports a setting that became null as a change", () => {
    const days = [used(0), { ...used(1), settings: { ...BASE, ramp_time: null } }];

    expect(findSettingsChanges(days, date(0))).toEqual([
      { night: date(1), setting: "ramp_time", old_value: 20, new_value: null },
    ]);
  });
});
