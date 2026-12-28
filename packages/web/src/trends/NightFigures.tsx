import {
  PREVIOUS_NIGHTS,
  SummaryStep,
  type MetricValues,
  type NightSummary,
} from "@airway/contract/api/summary";
import { AdjustmentsPopover } from "./AdjustmentsPopover.tsx";
import { FigureCard } from "./FigureCard.tsx";
import {
  formatDifference,
  formatMeasureParts,
  formatMeasureText,
  getNightsUnit,
  type MeasureParts,
} from "./series.ts";
import { getNightsMetric } from "./tiles.ts";

/** Resolves to the summary of a night with figures. */
export type RecordedNight = Extract<NightSummary, { status: "recorded" }>;

const getUnit = (name: string): ReturnType<typeof getNightsUnit> =>
  getNightsUnit(getNightsMetric(name), SummaryStep.Night);
const getParts = (values: MetricValues, name: string): MeasureParts =>
  formatMeasureParts(values[name] ?? null, getUnit(name));
const getText = (values: MetricValues, name: string): string =>
  formatMeasureText(values[name] ?? null, getUnit(name));

/**
 * Returns the caption that explains the differences. `nights` is the number of previous nights that
 * have data.
 */
function getCaption(nights: number): string {
  if (nights === 0) {
    return `The previous ${String(PREVIOUS_NIGHTS)} nights have no data to compare with.`;
  }

  const compared =
    nights === PREVIOUS_NIGHTS
      ? `the previous ${String(PREVIOUS_NIGHTS)} nights`
      : `the ${String(nights)} ${nights === 1 ? "night" : "nights"} with data in the previous ${String(PREVIOUS_NIGHTS)}`;

  return `Compared with ${compared}: average AHI and usage, median leak and pressure.`;
}

/**
 * Joins the parts of a footer with dots. Each part uses non-breaking spaces, so a line breaks only
 * between two parts.
 */
const joinParts = (parts: string[]): string =>
  parts.map((part) => part.replaceAll(" ", "\u{A0}")).join(" · ");

/**
 * Returns the indexes that add up to the AHI. The text includes the unclassified index only when
 * it's above 0, because it's 0 on most nights.
 */
const formatIndexes = (values: MetricValues): string =>
  joinParts([
    `Obstructive ${getText(values, "oai")}`,
    `Central ${getText(values, "cai")}`,
    `Hypopnea ${getText(values, "hi")}`,
    ...((values["uai"] ?? 0) > 0 ? [`Unclassified ${getText(values, "uai")}`] : []),
  ]);

const formatSessions = (values: MetricValues): string =>
  joinParts([
    `${getText(values, "sessions")} ${values["sessions"] === 1 ? "session" : "sessions"}`,
    `longest ${getText(values, "longest_stretch")}`,
  ]);

/**
 * Renders the four cards and their caption for a night with figures.
 *
 * - A badge on each card shows the difference from the previous 30 nights.
 * - On a night with adjustments, the AHI card shows the machine's AHI and the adjusted AHI, such
 *   as "6.0 / 5.6". The badge compares the machine's AHI with the previous nights.
 */
export function NightFigures({ summary }: { summary: RecordedNight }): React.JSX.Element {
  const { night, values, adjustments, previous } = summary;
  const getDifference = (name: string): string | null =>
    formatDifference(values[name] ?? null, previous.values[name] ?? null, getUnit(name));
  const ahi = getParts(values, "ahi");
  const usage = getParts(values, "usage");
  const leak = getParts(values, "leak_p95");
  const pressure = getParts(values, "mask_pressure_p95");
  const adjusted = getParts(values, "adjusted_ahi").value;
  const hasAdjusted = (values["adjusted_ahi"] ?? null) !== null;

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
        <FigureCard
          difference={getDifference("ahi")}
          footer={formatIndexes(values)}
          title={
            adjustments.length === 0 ? (
              "AHI"
            ) : (
              <>
                AHI / adjusted
                <AdjustmentsPopover
                  adjusted={hasAdjusted ? adjusted : null}
                  adjustments={adjustments}
                  machine={ahi.value}
                  night={night}
                />
              </>
            )
          }
          unit=""
        >
          <strong className="font-semibold">{ahi.value}</strong>
          {adjustments.length === 0 ? null : (
            <span className="font-normal text-muted-foreground"> / {adjusted}</span>
          )}
        </FigureCard>
        <FigureCard
          difference={getDifference("usage")}
          footer={formatSessions(values)}
          title="Usage"
          unit={usage.unit}
        >
          {usage.value}
        </FigureCard>
        <FigureCard
          difference={getDifference("leak_p95")}
          footer={
            previous.nights === 0
              ? "–"
              : `${String(previous.nights)}-night median ${getText(previous.values, "leak_p95")}`
          }
          title="Leak P95"
          unit={leak.unit}
        >
          {leak.value}
        </FigureCard>
        <FigureCard
          difference={getDifference("mask_pressure_p95")}
          footer={`Median ${getText(values, "mask_pressure_p50")}`}
          title="Pressure P95"
          unit={pressure.unit}
        >
          {pressure.value}
        </FigureCard>
      </div>
      <p className="text-xs text-muted-foreground">{getCaption(previous.nights)}</p>
    </>
  );
}
