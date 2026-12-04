import { describe, expect, it } from "vitest";
import { buildInstructions } from "../../src/mcp/instructions.ts";

const today = Temporal.PlainDate.from("2030-06-01");
const profile = {
  name: "Test Patient",
  birthDate: Temporal.PlainDate.from("2016-07-23"),
  adultRulesFrom13: false,
};

describe("buildInstructions", () => {
  it("states the name, the age in whole years, and the device, and omits the birth date", () => {
    const text = buildInstructions({ profile, deviceModel: "AirSense 11", today });

    expect(text).toContain("Test Patient is 13 years old");
    expect(text).toContain("The device is a AirSense 11.");
    expect(text).not.toMatch(/2016|07-23|July/v);
  });

  it.each([
    ["a child", profile, "pediatric"],
    ["a 13-year-old with adult rules from 13", { ...profile, adultRulesFrom13: true }, "adult"],
    ["an adult", { ...profile, birthDate: Temporal.PlainDate.from("1990-01-01") }, "adult"],
  ])("names the rule set for %s", (_who, patient, rules) => {
    const text = buildInstructions({ profile: patient, deviceModel: null, today });

    expect(text).toContain(`Today the rule set is ${rules}.`);
  });

  it("says the device isn't known before the first import", () => {
    const text = buildInstructions({ profile, deviceModel: null, today });

    expect(text).toContain("The device model isn't known yet");
  });

  it("stays under 1,500 characters with the longest name the config allows", () => {
    const text = buildInstructions({
      profile: { ...profile, name: "N".repeat(80) },
      deviceModel: "M".repeat(80),
      today,
    });

    expect(text.length).toBeLessThan(1500);
  });
});
