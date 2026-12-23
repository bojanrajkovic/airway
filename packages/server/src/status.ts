// Builds the status for app.status and the MCP instructions.
import type { AppStatus } from "@airway/contract/api/status";
import { ruleSetFor } from "@airway/contract/profile";
import { SpanStatusCode } from "@opentelemetry/api";
import { ATTR_ERROR_TYPE } from "./attributes.ts";
import type { Config } from "./config.ts";
import { getErrorKind } from "./db/query.ts";
import type { Ran, RunRefused } from "./db/run.ts";
import type { Logger } from "./logger.ts";
import type { Imported, ImportedDataService } from "./query/imported-data-service.ts";
import { getCurrentSpan, Traced } from "./telemetry.ts";

// An MCP client can't connect until the read finishes, so `readForAgent` treats a read that takes
// longer than this as failed. /readyz has the same limit.
const READ_LIMIT = Temporal.Duration.from({ seconds: 2 });

type StatusCore = {
  config: Pick<Config, "patient" | "timeZone">;
  clock: () => Temporal.Instant;
};

type PatientStatus = Pick<AppStatus, "displayName" | "age" | "ruleSet">;

/**
 * What airway knows about the device. `not_imported` means that `ImportedDataService` returned a
 * null `deviceModel`, and `read_failed` means that it returned a `RunRefused` or threw an error.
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
function getPatientStatus({ config, clock }: StatusCore): PatientStatus {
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
    ...getPatientStatus(core),
    deviceModel,
    nights: nights === null ? null : { first: nights.from, last: nights.to },
    derivedVersion,
    timeZone: core.config.timeZone,
  };
}

/**
 * Reads the imported data and combines it with the config and today's date. `readLimit` is how long
 * `readForAgent` waits for the data. Tests shorten it.
 */
export class StatusService {
  private readonly log: Logger;

  constructor(
    private readonly imported: ImportedDataService,
    private readonly core: StatusCore & { logger: Logger },
    private readonly readLimit = READ_LIMIT,
  ) {
    this.log = core.logger.child({ module: "StatusService" });
  }

  @Traced()
  async read(signal: AbortSignal): Promise<Ran<AppStatus> | RunRefused> {
    const outcome = await this.imported.read(signal);

    return outcome.kind === "ran"
      ? { kind: "ran", result: toAppStatus(this.core, outcome.result) }
      : outcome;
  }

  /**
   * Returns the values that the MCP instructions state. When the read fails or takes longer than 2
   * seconds, this method returns a `read_failed` device instead of throwing, so an MCP client can
   * still connect.
   */
  @Traced()
  async readForAgent(signal: AbortSignal): Promise<AgentStatus> {
    return { ...getPatientStatus(this.core), device: await this.readDevice(signal) };
  }

  /**
   * Returns the device from the imported data. When the read fails, records the error's kind on the
   * caller's span.
   */
  private async readDevice(signal: AbortSignal): Promise<Device> {
    const span = getCurrentSpan();
    const limit = AbortSignal.timeout(this.readLimit.total("milliseconds"));
    const reportReadFailed = (kind: string): Device => {
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute(ATTR_ERROR_TYPE, kind);

      return { kind: "read_failed" };
    };

    try {
      const outcome = await this.imported.read(AbortSignal.any([signal, limit]));
      if (outcome.kind === "cancelled" && limit.aborted) {
        this.log.warn("imported data not read in time");

        return reportReadFailed("timeout");
      }

      if (outcome.kind !== "ran") {
        return reportReadFailed(outcome.kind);
      }

      const { deviceModel } = outcome.result;

      return deviceModel === null
        ? { kind: "not_imported" }
        : { kind: "known", model: deviceModel };
    } catch (error) {
      this.log.error({ err: error }, "imported data not read");

      return reportReadFailed(getErrorKind(error));
    }
  }
}
