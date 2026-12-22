type Outcome = { kind: string };
type WithResult = { kind: "ran" };

const isRan = <T extends Outcome>(outcome: T): outcome is Extract<T, WithResult> =>
  outcome.kind === "ran";

/** Returns `outcome` when the run has a result. Throws for any other outcome, so the test fails. */
export function ran<T extends Outcome>(outcome: T): Extract<T, WithResult> {
  if (!isRan(outcome)) {
    throw new Error(`the run has no result: ${JSON.stringify(outcome)}`);
  }

  return outcome;
}
