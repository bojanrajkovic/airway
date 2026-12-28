import type { QueryResult } from "@airway/contract/api/query";
import {
  SummaryStep,
  type NightSummary,
  type RangeSummary,
  type SettingChange,
} from "@airway/contract/api/summary";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import { Link } from "@tanstack/react-router";
import { MARKER_KINDS, MARKER_LABELS } from "../charts/markers.ts";
import { MarkerShape } from "../charts/MarkerShape.tsx";
import { TAB_LINK } from "../components/tabLink.ts";
import { formatRangeLabel } from "../lib/format.ts";
import { HeatmapTile } from "./HeatmapTile.tsx";
import { LastNightCard } from "./LastNightCard.tsx";
import { LineTile } from "./LineTile.tsx";
import { buildTrendMarkers, type MarkedNote } from "./markers.ts";
import { PercentileTile } from "./PercentileTile.tsx";
import { THERAPY_TILES, buildTileSpec } from "./tiles.ts";

/** Maps each step to its label in the step toggle. The rest of the app calls this step "night". */
const STEP_LABELS: Record<SummaryStep, string> = {
  [SummaryStep.Night]: "Day",
  [SummaryStep.Week]: "Week",
  [SummaryStep.Month]: "Month",
};

/**
 * Resolves to the trends page's data.
 *
 * - `lastNight` is the result of `summary.night` for last night.
 * - `summary` is the result of `summary.range` for the page's range and step.
 * - `settingsChanges` and `notes` are the changes and notes in the range. Each tile draws a
 *   marker for each one.
 * - `heatmap` is what `query.tile` returns for `buildHeatmapSpec(events, getHeatmapRange(range))`.
 * - `importedNights` lists the nights in the range whose detail files airway imported.
 * - `events` is the event type picked in the heatmap.
 * - The heatmap calls `onEventsChange` when the user picks another event type.
 */
export type TrendsViewProps = {
  lastNight: NightSummary;
  summary: RangeSummary;
  settingsChanges: SettingChange[];
  notes: MarkedNote[];
  heatmap: QueryResult;
  importedNights: Temporal.PlainDate[];
  events: HeatmapEvents;
  onEventsChange: (events: HeatmapEvents) => void;
};

/**
 * Renders the trends page: the Last night card, the step toggle, the range caption, the legend for the marker shapes,
 * the therapy tiles, and the event heatmap. Each step in the toggle links to the same range at
 * that step and keeps the `?events=` param. Each therapy tile links to its metric in the explorer.
 */
export function TrendsView({
  lastNight,
  summary,
  settingsChanges,
  notes,
  heatmap,
  importedNights,
  events,
  onEventsChange,
}: TrendsViewProps): React.JSX.Element {
  const markers = buildTrendMarkers(settingsChanges, notes);
  const from = summary.from.toString();
  const to = summary.to.toString();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">Trends</h1>
      <LastNightCard lastNight={lastNight} />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
        <nav aria-label="Step" className="flex flex-wrap gap-1">
          {Object.values(SummaryStep).map((step) => (
            <Link
              aria-current={step === summary.step ? "page" : false}
              className={TAB_LINK}
              key={step}
              params={{ step, from, to }}
              search={{ events }}
              to="/trends/$step/$from/$to"
            >
              {STEP_LABELS[step]}
            </Link>
          ))}
        </nav>
        <div className="flex justify-between gap-2 text-xs text-muted-foreground tabular-nums sm:gap-4">
          <span>{formatRangeLabel(summary, summary.buckets.length)}</span>
          <span className="flex gap-3">
            {MARKER_KINDS.map((kind) => (
              <span className="inline-flex items-center gap-1" key={kind}>
                <MarkerShape kind={kind} />
                {MARKER_LABELS[kind]}
              </span>
            ))}
          </span>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {THERAPY_TILES.map((tile) => {
          const spec = buildTileSpec(tile.metric.name, summary);

          return tile.kind === "line" ? (
            <LineTile
              adjusted={tile.adjusted}
              spec={spec}
              key={tile.title}
              markers={markers}
              metric={tile.metric}
              summary={summary}
              title={tile.title}
            />
          ) : (
            <PercentileTile
              fitAxis={tile.fitAxis}
              spec={spec}
              key={tile.title}
              markers={markers}
              metric={tile.metric}
              signal={tile.signal}
              summary={summary}
              title={tile.title}
            />
          );
        })}
      </div>
      <HeatmapTile
        events={events}
        importedNights={importedNights}
        onEventsChange={onEventsChange}
        range={summary}
        result={heatmap}
      />
    </div>
  );
}
