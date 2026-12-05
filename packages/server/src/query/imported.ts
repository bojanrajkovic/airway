// Reads the device model, the night range, and the version that the last import wrote to derived.
import { errAsync, okAsync, type ResultAsync } from "neverthrow";
import { inSpanAsync } from "../telemetry.ts";
import type { QueryRunner, RunError } from "./run.ts";

/** Describes the imported data. Every field is null until the first import finishes. */
export type Imported = {
  deviceModel: string | null;
  /** `nights` holds the first and last imported night. */
  nights: { from: Temporal.PlainDate; to: Temporal.PlainDate } | null;
  derivedVersion: number | null;
};

export const NOTHING_IMPORTED: Imported = { deviceModel: null, nights: null, derivedVersion: null };

const STATEMENT = `
select
  (select model from derived.device limit 1),
  (select min(night) from derived.nights),
  (select max(night) from derived.nights),
  (select derived_version from derived.meta)`;

const text = (cell: unknown): string | null => (typeof cell === "string" ? cell : null);
const date = (cell: unknown): Temporal.PlainDate | null =>
  cell instanceof Temporal.PlainDate ? cell : null;

export class ImportedData {
  readonly #runner: QueryRunner;

  constructor(runner: QueryRunner) {
    this.#runner = runner;
  }

  /** Reads the device model, the night range, and `derived_version` in one statement. */
  read(signal: AbortSignal): ResultAsync<Imported, RunError> {
    return inSpanAsync("imported.read", () =>
      this.#runner
        .run([{ text: STATEMENT }], signal)
        .map(([{ rows }]): Imported => {
          const [model, from, to, version] = rows[0] ?? [];
          const first = date(from);
          const last = date(to);

          return {
            deviceModel: text(model),
            nights: first === null || last === null ? null : { from: first, to: last },
            derivedVersion: typeof version === "number" ? version : null,
          };
        })
        // Before the first rebuild, the derived tables don't exist and the statement fails.
        .orElse((error) =>
          error.kind === "sql_error" ? okAsync(NOTHING_IMPORTED) : errAsync(error),
        ),
    );
  }
}
