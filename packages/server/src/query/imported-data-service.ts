// Reads the device model, the night range, and the version that the last import wrote to derived.
import type { QueryRunner, Ran, RunRefused } from "../db/run.ts";
import { Traced } from "../telemetry.ts";

/** Describes the imported data. Every field is null until the first import finishes. */
export type Imported = {
  deviceModel: string | null;
  /** `nights` holds the first and last imported night. */
  nights: { from: Temporal.PlainDate; to: Temporal.PlainDate } | null;
  derivedVersion: number | null;
};

const NOTHING_IMPORTED: Imported = { deviceModel: null, nights: null, derivedVersion: null };

const STATEMENT = `
select
  (select model from derived.device limit 1),
  (select min(night) from derived.nights),
  (select max(night) from derived.nights),
  (select derived_version from derived.meta)`;

const toText = (cell: unknown): string | null => (typeof cell === "string" ? cell : null);
const toDate = (cell: unknown): Temporal.PlainDate | null =>
  cell instanceof Temporal.PlainDate ? cell : null;

// The SQLSTATE codes for a missing table and a missing schema. The derived tables are missing until
// the first rebuild.
const MISSING: readonly (string | undefined)[] = ["42P01", "3F000"];

export class ImportedDataService {
  constructor(private readonly runner: QueryRunner) {}

  /**
   * Reads the device model, the night range, and `derived_version` in one statement. Returns
   * `NOTHING_IMPORTED` when the derived tables don't exist.
   */
  @Traced()
  async read(signal: AbortSignal): Promise<Ran<Imported> | RunRefused> {
    // The tables are missing until the first import, so a missing table isn't an error.
    const outcome = await this.runner.run([{ text: STATEMENT }], signal, {
      brokenSqlLevel: "info",
    });
    if (outcome.kind !== "ran") {
      return outcome.kind === "sql_error" && MISSING.includes(outcome.code)
        ? { kind: "ran", result: NOTHING_IMPORTED }
        : outcome;
    }

    const [{ rows }] = outcome.results;
    const [model, from, to, version] = rows[0] ?? [];
    const first = toDate(from);
    const last = toDate(to);

    return {
      kind: "ran",
      result: {
        deviceModel: toText(model),
        nights: first === null || last === null ? null : { from: first, to: last },
        derivedVersion: typeof version === "number" ? version : null,
      },
    };
  }
}
