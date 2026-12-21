// Builds the values that app.status returns and the MCP instructions state.
import type { AppStatus } from "@airway/contract/api/status";
import { ruleSetFor } from "@airway/contract/profile";
import type { Imported } from "./query/imported-data-service.ts";
import type { Config } from "./config.ts";

/**
 * Combines the configured patient and home time zone with the imported data. It calculates the age
 * and the rule set for today's date in the home time zone, and returns the age in place of the
 * birth date.
 */
export function toAppStatus(
  core: { config: Pick<Config, "patient" | "timeZone">; clock: () => Temporal.Instant },
  { deviceModel, nights, derivedVersion }: Imported,
): AppStatus {
  const { config, clock } = core;
  const today = clock().toZonedDateTimeISO(config.timeZone).toPlainDate();
  const { birthDate } = config.patient;
  const { years, months } = birthDate.until(today, { largestUnit: "years" });
  // In other years, `until` puts a 29 February birthday on 1 March, and `ruleSetFor` puts it on 28 February.
  const birthday = Temporal.PlainDate.compare(birthDate.add({ years: years + 1 }), today) <= 0;

  return {
    displayName: config.patient.name,
    age: birthday ? { years: years + 1, months: 0 } : { years, months },
    ruleSet: ruleSetFor(today, config.patient),
    deviceModel,
    nights: nights === null ? null : { first: nights.from, last: nights.to },
    derivedVersion,
    timeZone: config.timeZone,
  };
}
