import { SummaryStep, type NightSummary, type SummaryRange } from "@airway/contract/api/summary";
import type { Api } from "../../src/api/trpc.ts";
import { getHeatmapRange } from "../../src/trends/heatmap.ts";
import type { TrendsState } from "../../src/trends/params.ts";
import { createTrendsQueries } from "../../src/trends/queries.ts";
import { heatmapResult } from "./heatmap.ts";
import { rangeSummary, therapyFill } from "./summaries.ts";

const unusedNight = (night: Temporal.PlainDate, lastNight: Temporal.PlainDate): NightSummary => ({
  night,
  lastNight,
  previous: { nights: 0, values: {} },
  status: "unused",
});

/**
 * Stores synthetic results in `api`'s cache for the six queries that the trends page reads for
 * `range`, `events`, and `night`. `lastNight` defaults to the end of the range. The night's summary
 * has the status `unused`, and the notes, settings changes, and heatmap results are empty.
 */
export function preloadTrends(
  api: Api,
  range: SummaryRange,
  {
    events = "all",
    night = null,
    lastNight = range.to,
  }: Partial<Omit<TrendsState, "range">> & { lastNight?: Temporal.PlainDate } = {},
): void {
  const queries = createTrendsQueries(api.trpc, { range, events, night });
  const nights = {
    ...getHeatmapRange({ from: range.from, to: range.to }),
    step: SummaryStep.Night,
  };

  api.queryClient.setQueryData(queries.night.queryKey, unusedNight(night ?? lastNight, lastNight));
  api.queryClient.setQueryData(
    queries.summary.queryKey,
    rangeSummary(range, therapyFill(range.step)),
  );
  api.queryClient.setQueryData(
    queries.nights.queryKey,
    rangeSummary(nights, therapyFill(SummaryStep.Night)),
  );
  api.queryClient.setQueryData(queries.settingsChanges.queryKey, []);
  api.queryClient.setQueryData(queries.notes.queryKey, []);
  api.queryClient.setQueryData(queries.heatmap.queryKey, heatmapResult(nights, []));
}
