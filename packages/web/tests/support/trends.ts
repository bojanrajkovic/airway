import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import type { Api } from "../../src/api/trpc.ts";
import { getHeatmapRange } from "../../src/trends/heatmap.ts";
import { createTrendsQueries } from "../../src/trends/queries.ts";
import { heatmapResult } from "./heatmap.ts";
import { rangeSummary, therapyFill } from "./summaries.ts";

/**
 * Stores synthetic results in `api`'s cache for the six queries that the trends page reads for
 * `range` and `events`. The last-night result has the status `unused`, and the notes, settings
 * changes, and heatmap results are empty.
 */
export function preloadTrends(api: Api, range: SummaryRange, events: HeatmapEvents = "all"): void {
  const queries = createTrendsQueries(api.trpc, range, events);
  const nights = {
    ...getHeatmapRange({ from: range.from, to: range.to }),
    step: SummaryStep.Night,
  };

  api.queryClient.setQueryData(queries.lastNight.queryKey, {
    night: range.to,
    lastNight: range.to,
    previous: { nights: 0, values: {} },
    status: "unused",
  });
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
