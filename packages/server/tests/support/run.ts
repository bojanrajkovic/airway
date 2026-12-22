import type { RunRefused } from "../../src/db/run.ts";

/** Returns `outcome` when the run has a result. Throws for a `RunRefused`, which fails the test. */
export function ran<T extends { kind: "ran" }>(outcome: T | RunRefused): T {
  if (outcome.kind !== "ran") {
    throw new Error(`the run was refused: ${JSON.stringify(outcome)}`);
  }

  return outcome;
}
