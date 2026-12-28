import { SummaryStep } from "@airway/contract/api/summary";
import { buildHeatmapSpec } from "@airway/contract/query/heatmap";
import type { Api } from "../api/trpc.ts";
import { getHeatmapRange } from "./heatmap.ts";
import type { TrendsState } from "./params.ts";

// The page fetches a result again once its cached copy is a minute old.
const STALE = { staleTime: 60_000 };

/**
 * Returns the options of the six queries that the trends page reads for `state`. The route's loader
 * and `TrendsPage` both call it, so they use the same cache keys.
 *
 * `nights` is a night-step `summary.range` call over the heatmap's nights. `TrendsPage` takes the
 * imported nights from the buckets of `nights`. On a night-step page of 365 nights or fewer,
 * `nights` and `summary` have the same key, so they share one cache entry and the page makes one
 * call.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers each query's options type
export function createTrendsQueries(trpc: Api["trpc"], { range, events, night }: TrendsState) {
  const nights = { from: range.from, to: range.to };
  const heatmapNights = getHeatmapRange(nights);

  return {
    night: trpc.summary.night.queryOptions(night === null ? {} : { night }, STALE),
    summary: trpc.summary.range.queryOptions(range, STALE),
    nights: trpc.summary.range.queryOptions({ step: SummaryStep.Night, ...heatmapNights }, STALE),
    settingsChanges: trpc.summary.settingsChanges.queryOptions(nights, STALE),
    notes: trpc.notes.list.queryOptions(nights, STALE),
    heatmap: trpc.query.tile.queryOptions(buildHeatmapSpec(events, heatmapNights), STALE),
  };
}

/** Returns the options for a `summary.range` query that fetches each night in the month of `day`. */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the query's options type
export function buildMonthQuery(trpc: Api["trpc"], day: Temporal.PlainDate) {
  return trpc.summary.range.queryOptions(
    {
      step: SummaryStep.Night,
      from: day.with({ day: 1 }),
      to: day.with({ day: day.daysInMonth }),
    },
    STALE,
  );
}
