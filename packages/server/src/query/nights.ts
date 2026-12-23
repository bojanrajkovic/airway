import { getLastNightKey } from "@airway/contract/api/last-night";
import type { Nights } from "@airway/contract/query/spec";

/** Holds the first and last night that a query reads, both included. */
export type NightRange = { from: Temporal.PlainDate; to: Temporal.PlainDate };

/**
 * Returns the nights that a spec's range covers at `now`. The most recent `last` nights end at
 * last night, which is yesterday's date in `zone`. A range with two dates is returned as written.
 */
export function resolveNights(range: Nights, now: Temporal.Instant, zone: string): NightRange {
  if ("last" in range) {
    const to = getLastNightKey(now, zone);

    return { from: to.subtract({ days: range.last - 1 }), to };
  }

  return { from: Temporal.PlainDate.from(range.from), to: Temporal.PlainDate.from(range.to) };
}
