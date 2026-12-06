import type { QueryResult } from "@airway/contract/api/query";
import {
  SummaryStep,
  type LastNightSummary,
  type RangeSummary,
  type SettingChange,
} from "@airway/contract/api/summary";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import { createLink } from "@tanstack/react-router";
import { VisuallyHidden } from "react-aria-components/VisuallyHidden";
import { MARKER_PATHS } from "../charts/markers.ts";
import { rangeLabel } from "../lib/format.ts";
import { Link } from "../ui/aria/Link.tsx";
import { HeatmapTile } from "./HeatmapTile.tsx";
import { LastNightCard } from "./LastNightCard.tsx";
import { LineTile } from "./LineTile.tsx";
import { trendMarkers, type MarkedNote } from "./markers.ts";
import { PercentileTile } from "./PercentileTile.tsx";
import { THERAPY_TILES, tileSpec } from "./tiles.ts";
import styles from "./TrendsView.module.css";

const StepLink = createLink(Link);

/** Maps each step to its label in the step toggle. The rest of the app calls this step "night". */
const STEP_LABELS: Record<SummaryStep, string> = {
  [SummaryStep.Night]: "Day",
  [SummaryStep.Week]: "Week",
  [SummaryStep.Month]: "Month",
};

/**
 * Resolves to the trends page's data.
 *
 * - `lastNight` is the result of `summary.lastNight`.
 * - `summary` is the result of `summary.range` for the page's range and step.
 * - `settingsChanges` and `notes` are the changes and notes in the range. Each tile draws a
 *   marker for each one.
 * - `heatmap` is the result of `heatmapSpec(events, heatmapRange(range))`.
 * - `importedNights` lists the nights that airway imported in the range.
 * - `events` is the event type picked in the heatmap.
 * - The heatmap calls `onEventsChange` when the user picks another event type.
 */
export type TrendsViewProps = {
  lastNight: LastNightSummary;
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
  const markers = trendMarkers(settingsChanges, notes);
  const from = summary.from.toString();
  const to = summary.to.toString();

  return (
    <>
      <VisuallyHidden elementType="h1">Trends</VisuallyHidden>
      <LastNightCard lastNight={lastNight} />
      <div className={styles.toolbar}>
        <nav aria-label="Step" className={styles.steps}>
          {Object.values(SummaryStep).map((step) => (
            <StepLink
              aria-current={step === summary.step ? "page" : false}
              className={styles.step}
              key={step}
              params={{ step, from, to }}
              search={{ events }}
              to="/trends/$step/$from/$to"
            >
              {STEP_LABELS[step]}
            </StepLink>
          ))}
        </nav>
        <div className={styles.meta}>
          <span>{rangeLabel(summary, summary.buckets.length)}</span>
          <span className={styles.legend}>
            <span className={styles.key}>
              <svg aria-hidden="true" className={styles.shape} viewBox="0 0 10 10">
                <path d={MARKER_PATHS.settings} />
              </svg>
              settings change
            </span>
            <span className={styles.key}>
              <svg aria-hidden="true" className={styles.shape} viewBox="0 0 10 10">
                <path d={MARKER_PATHS.note} />
              </svg>
              note
            </span>
          </span>
        </div>
      </div>
      <div className={styles.grid}>
        {THERAPY_TILES.map((tile) => {
          const spec = tileSpec(tile.metric.name, summary);

          return tile.kind === "line" ? (
            <LineTile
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
    </>
  );
}
