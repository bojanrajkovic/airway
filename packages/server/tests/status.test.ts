import { RuleSet } from "@airway/contract/profile";
import { describe, expect, it } from "vitest";
import { NOTHING_IMPORTED, type Imported } from "../src/query/imported-nights-service.ts";
import { toAppStatus } from "../src/status.ts";
import { testContext } from "./support/context.ts";

const IMPORTED: Imported = {
  deviceModel: "AirSense 11",
  nights: {
    from: Temporal.PlainDate.from("2030-01-10"),
    to: Temporal.PlainDate.from("2030-02-20"),
  },
  derivedVersion: 3,
};

/** Returns the status for a patient born on `birthDate`, at `now`, in America/Chicago. */
function statusFor(
  birthDate: string,
  now: string,
  adultRulesFrom13 = false,
): ReturnType<typeof toAppStatus> {
  const { config } = testContext();
  const patient = {
    ...config.patient,
    birthDate: Temporal.PlainDate.from(birthDate),
    adultRulesFrom13,
  };

  return toAppStatus(
    { config: { ...config, patient }, clock: () => Temporal.Instant.from(now) },
    IMPORTED,
  );
}

describe("toAppStatus", () => {
  it("returns the config's name and time zone with the imported device, nights, and version", () => {
    expect(statusFor("2016-07-23", "2030-06-01T18:00:00Z")).toEqual({
      displayName: "Test Patient",
      age: { years: 13, months: 10 },
      ruleSet: RuleSet.Pediatric,
      deviceModel: "AirSense 11",
      nights: { first: IMPORTED.nights?.from, last: IMPORTED.nights?.to },
      derivedVersion: 3,
      timeZone: "America/Chicago",
    });
  });

  it("returns a null device, nights, and version before the first import", () => {
    const { deviceModel, nights, derivedVersion } = toAppStatus(testContext(), NOTHING_IMPORTED);

    expect({ deviceModel, nights, derivedVersion }).toEqual(NOTHING_IMPORTED);
  });

  it.each([
    ["the day before a birthday", "2016-07-23", "2030-07-22T18:00:00Z", { years: 13, months: 11 }],
    ["a birthday", "2016-07-23", "2030-07-23T18:00:00Z", { years: 14, months: 0 }],
    // 04:00 UTC on 23 July is still 22 July in America/Chicago.
    [
      "a birthday that hasn't started in the home zone",
      "2016-07-23",
      "2030-07-23T04:00:00Z",
      { years: 13, months: 11 },
    ],
    [
      "28 February for a 29 February birth date",
      "2016-02-29",
      "2030-02-28T18:00:00Z",
      { years: 14, months: 0 },
    ],
  ])("counts the age on %s", (_day, birthDate, now, age) => {
    expect(statusFor(birthDate, now).age).toEqual(age);
  });

  it.each([
    ["a 13-year-old", "2016-07-23", false, RuleSet.Pediatric],
    ["a 13-year-old with adult rules from 13", "2016-07-23", true, RuleSet.Adult],
    ["an adult", "1990-01-01", false, RuleSet.Adult],
  ])("names the rule set for %s", (_who, birthDate, adultRulesFrom13, ruleSet) => {
    expect(statusFor(birthDate, "2030-06-01T18:00:00Z", adultRulesFrom13).ruleSet).toBe(ruleSet);
  });

  it("returns the age in place of the birth date", () => {
    expect(JSON.stringify(statusFor("2016-07-23", "2030-06-01T18:00:00Z"))).not.toMatch(
      /2016|07-23/v,
    );
  });
});
