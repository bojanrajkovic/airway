// Builds the status for app.status and the MCP instructions.
import type { AppStatus } from "@airway/contract/api/status";
import { ruleSetFor } from "@airway/contract/profile";
import type { ResultAsync } from "neverthrow";
import type { Config } from "./config.ts";
import type { RunError } from "./db/run.ts";
import {
  NOTHING_IMPORTED,
  type Imported,
  type ImportedDataService,
} from "./query/imported-data-service.ts";

type StatusCore = {
  config: Pick<Config, "patient" | "timeZone">;
  clock: () => Temporal.Instant;
};

/**
 * Combines the configured patient and home time zone with the imported data. It calculates the age
 * and the rule set for today's date in the home time zone, and returns the age in place of the
 * birth date.
 */
export function toAppStatus(
  { config, clock }: StatusCore,
  { deviceModel, nights, derivedVersion }: Imported,
): AppStatus {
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

/** Reads the imported data and combines it with the config and today's date. */
export class StatusService {
  constructor(
    private readonly imported: Pick<ImportedDataService, "read">,
    private readonly core: StatusCore,
  ) {}

  read(signal: AbortSignal): ResultAsync<AppStatus, RunError> {
    return this.imported.read(signal).map((imported) => toAppStatus(this.core, imported));
  }

  /**
   * Returns the same status as `read`. When the read fails, it sets the device model, the nights,
   * and the derived version to null, so an MCP client can still connect. `QueryRunner` has already
   * logged the failure.
   */
  async readOrEmpty(signal: AbortSignal): Promise<AppStatus> {
    const imported = await this.imported.read(signal).unwrapOr(NOTHING_IMPORTED);

    return toAppStatus(this.core, imported);
  }
}
