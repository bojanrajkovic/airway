import { RuleSet } from "@airway/contract/profile";
import { describe, expect, it } from "vitest";
import { buildInstructions } from "../../src/mcp/instructions.ts";

const status = {
  displayName: "Test Patient",
  age: { years: 13, months: 10 },
  ruleSet: RuleSet.Pediatric,
  deviceModel: "AirSense 11",
};

describe("buildInstructions", () => {
  it("states the name, the age in whole years, the device, and the rule set", () => {
    const text = buildInstructions(status);

    expect(text).toContain("Test Patient is 13 years old");
    expect(text).toContain("The device is a AirSense 11.");
    expect(text).toContain("Today the rule set is pediatric.");
  });

  it("says the device isn't known before the first import", () => {
    const text = buildInstructions({ ...status, deviceModel: null });

    expect(text).toContain("The device model isn't known yet");
  });

  it("stays under 1,500 characters with the longest name the config allows", () => {
    const text = buildInstructions({
      ...status,
      displayName: "N".repeat(80),
      deviceModel: "M".repeat(80),
    });

    expect(text.length).toBeLessThan(1500);
  });
});
