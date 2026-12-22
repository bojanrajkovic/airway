// Builds the status for app.status and the MCP instructions.
import type { AppStatus } from "@airway/contract/api/status";
import { ruleSetFor } from "@airway/contract/profile";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ResultAsync } from "neverthrow";
import { ATTR_ERROR_TYPE } from "./attributes.ts";
import type { Config } from "./config.ts";
import type { RunError } from "./db/run.ts";
import type { Imported, ImportedDataService } from "./query/imported-data-service.ts";
import { currentSpan, Traced } from "./telemetry.ts";

type StatusCore = {
  config: Pick<Config, "patient" | "timeZone">;
  clock: () => Temporal.Instant;
};

type PatientStatus = Pick<AppStatus, "displayName" | "age" | "ruleSet">;

/**
 * What airway knows about the device. `not_imported` means that `ImportedDataService` returned a
 * null `deviceModel`, and `read_failed` means that it returned an error.
 */
export type Device =
  | { kind: "known"; model: string }
  | { kind: "not_imported" }
  | { kind: "read_failed" };

/** The values that the MCP instructions state. */
export type AgentStatus = PatientStatus & { device: Device };

/**
 * Calculates the patient's age and rule set for today's date in the home time zone, and returns the
 * age in place of the birth date.
 */
function patientStatus({ config, clock }: StatusCore): PatientStatus {
  const today = clock().toZonedDateTimeISO(config.timeZone).toPlainDate();
  const { birthDate } = config.patient;
  const { years, months } = birthDate.until(today, { largestUnit: "years" });
  // In other years, `until` puts a 29 February birthday on 1 March, and `ruleSetFor` puts it on 28 February.
  const birthday = Temporal.PlainDate.compare(birthDate.add({ years: years + 1 }), today) <= 0;

  return {
    displayName: config.patient.name,
    age: birthday ? { years: years + 1, months: 0 } : { years, months },
    ruleSet: ruleSetFor(today, config.patient),
  };
}

/** Combines the configured patient and home time zone with the imported data. */
export function toAppStatus(
  core: StatusCore,
  { deviceModel, nights, derivedVersion }: Imported,
): AppStatus {
  return {
    ...patientStatus(core),
    deviceModel,
    nights: nights === null ? null : { first: nights.from, last: nights.to },
    derivedVersion,
    timeZone: core.config.timeZone,
  };
}

/** Reads the imported data and combines it with the config and today's date. */
export class StatusService {
  constructor(
    private readonly imported: Pick<ImportedDataService, "read">,
    private readonly core: StatusCore,
  ) {}

  @Traced()
  read(signal: AbortSignal): ResultAsync<AppStatus, RunError> {
    return this.imported.read(signal).map((imported) => toAppStatus(this.core, imported));
  }

  /**
   * Returns the values that the MCP instructions state. When the read fails, this method returns a
   * `read_failed` device instead of an error, so an MCP client can still connect. It records the
   * error on the span but doesn't log it, because `QueryRunner` has already logged it.
   */
  @Traced()
  async readForAgent(signal: AbortSignal): Promise<AgentStatus> {
    const span = currentSpan();
    const device = await this.imported.read(signal).match(
      ({ deviceModel }): Device =>
        deviceModel === null ? { kind: "not_imported" } : { kind: "known", model: deviceModel },
      (error): Device => {
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.setAttribute(ATTR_ERROR_TYPE, error.kind);

        return { kind: "read_failed" };
      },
    );

    return { ...patientStatus(this.core), device };
  }
}
