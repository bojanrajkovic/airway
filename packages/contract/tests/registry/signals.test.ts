import { describe, expect, it } from "vitest";
import { STR_SETTINGS } from "../../src/registry/signals.ts";

describe("STR_SETTINGS", () => {
  it("names a setting by its label unless the setting has its own name", () => {
    const names = new Map<string, string>(STR_SETTINGS);

    expect(names.get("S.AS.MinPress")).toBe("min_pressure");
    expect(names.get("S.Mask")).toBe("S.Mask");
    expect(names.size).toBe(22);
  });
});
