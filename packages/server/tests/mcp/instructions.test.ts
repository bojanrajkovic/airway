import { RuleSet } from "@airway/contract/profile";
import { describe, expect, it } from "vitest";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import type { Device } from "../../src/status.ts";

const status = {
  displayName: "Test Patient",
  age: { years: 13, months: 10 },
  ruleSet: RuleSet.Pediatric,
  device: { kind: "known", model: "AirSense 11" } as const,
};

describe("buildInstructions", () => {
  it("states the name, the age in whole years, the device, and the rule set", () => {
    const text = buildInstructions(status);

    expect(text).toContain("Test Patient is 13 years old");
    expect(text).toContain("The device is a AirSense 11.");
    expect(text).toContain("Today the rule set is pediatric.");
  });

  it("says the device isn't known before the first import", () => {
    const text = buildInstructions({ ...status, device: { kind: "not_imported" } });

    expect(text).toContain("The device model isn't known yet, because no data has been imported.");
  });

  it("reports a failed read and warns that tool calls may fail", () => {
    const text = buildInstructions({ ...status, device: { kind: "read_failed" } });

    expect(text).toContain(
      "airway couldn't read its data when you connected, so tool calls may fail. If one fails, try again later.",
    );
    expect(text).not.toContain("no data has been imported");
  });

  it.each<Device>([
    { kind: "known", model: "M".repeat(80) },
    { kind: "not_imported" },
    { kind: "read_failed" },
  ])(
    "stays under 1,500 characters with the longest name that the config allows, when the device is $kind",
    (device) => {
      const text = buildInstructions({ ...status, displayName: "N".repeat(80), device });

      expect(text.length).toBeLessThan(1500);
    },
  );
});
