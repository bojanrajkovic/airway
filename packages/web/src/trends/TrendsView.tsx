import type { QueryResult } from "@airway/contract/api/query";
import {
  SummaryStep,
  type NightSummary,
  type RangeSummary,
  type SettingChange,
} from "@airway/contract/api/summary";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import { Link } from "@tanstack/react-router";
import type { Api } from "../api/trpc.ts";
import { MARKER_KINDS, MARKER_LABELS } from "../charts/markers.ts";
import { MarkerShape } from "../charts/MarkerShape.tsx";
import { TAB_LINK } from "../components/tabLink.ts";
import { formatRangeLabel } from "../lib/format.ts";
import { HeatmapTile } from "./HeatmapTile.tsx";
import { LineTile } from "./LineTile.tsx";
import { buildTrendMarkers, type MarkedNote } from "./markers.ts";
import { NightCards } from "./NightCards.tsx";
import { NightNav } from "./NightNav.tsx";
import { buildTrendsTarget, type Imported, type TrendsState } from "./params.ts";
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
 * - `api` is the client that the calendar uses to find the nights that have figures.
 * - `state` has the range, the event type picked in the heatmap, and the picked night.
 * - `imported` has the first and last imported nights.
 * - `night` is the result of `summary.night` for the night that the page shows.
 * - `summary` is the result of `summary.range` for the page's range and step.
 * - `settingsChanges` and `notes` are the changes and notes in the range. Each tile draws a
 *   marker for each one.
 * - `heatmap` is what `query.tile` returns for `buildHeatmapSpec(events, getHeatmapRange(range))`.
 * - `importedNights` lists the nights in the range whose detail files airway imported.
 * - The heatmap calls `onEventsChange` when the user picks another event type.
 */
export type TrendsViewProps = {
  api: Api;
  state: TrendsState;
  imported: Imported;
  night: NightSummary;
  summary: RangeSummary;
  settingsChanges: SettingChange[];
  notes: MarkedNote[];
  heatmap: QueryResult;
  importedNights: Temporal.PlainDate[];
  onEventsChange: (events: HeatmapEvents) => void;
};

/**
 * Renders the trends page, from top to bottom:
 *
 * - the night controls, the range caption, the legend for the marker shapes, and the step toggle
 * - the night cards
 * - the therapy tiles
 * - the event heatmap
 *
 * Each step in the toggle links to the same range at that step and keeps the picked night and event
 * type. Each therapy tile links to its metric in the explorer.
 */
export function TrendsView({
  api,
  state,
  imported,
  night,
  summary,
  settingsChanges,
  notes,
  heatmap,
  importedNights,
  onEventsChange,
}: TrendsViewProps): React.JSX.Element {
  const markers = buildTrendMarkers(settingsChanges, notes);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">Trends</h1>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
        <NightNav
          api={api}
          events={state.events}
          imported={imported}
          lastNight={night.lastNight}
          night={night.night}
          range={state.range}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatRangeLabel(summary, summary.buckets.length)}
          </span>
          <span className="flex gap-3 text-xs text-muted-foreground">
            {MARKER_KINDS.map((kind) => (
              <span className="inline-flex items-center gap-1" key={kind}>
                <MarkerShape kind={kind} />
                {MARKER_LABELS[kind]}
              </span>
            ))}
          </span>
          <nav aria-label="Step" className="flex flex-wrap gap-1">
            {Object.values(SummaryStep).map((step) => (
              <Link
                {...buildTrendsTarget({ ...state, range: { ...state.range, step } })}
                aria-current={step === summary.step ? "page" : false}
                className={TAB_LINK}
                key={step}
              >
                {STEP_LABELS[step]}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <NightCards summary={night} />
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
        events={state.events}
        importedNights={importedNights}
        onEventsChange={onEventsChange}
        range={summary}
        result={heatmap}
      />
    </div>
  );
}
