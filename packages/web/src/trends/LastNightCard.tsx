import { SummaryStep, type LastNightSummary } from "@airway/contract/api/summary";
import { cn } from "cn";
import { useId } from "react";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatInstant, formatNightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { AdjustmentsPopover } from "./AdjustmentsPopover.tsx";
import { formatMeasureParts, getNightsUnit } from "./series.ts";
import { getNightsMetric } from "./tiles.ts";

/** Maps each status to the label beside the card's title. An arrived night's label is empty. */
const STATUS_LABELS: Record<LastNightSummary["status"], string> = {
  arrived: "",
  pending: "Pending",
  missing: "Missing",
  unused: "Not used",
};

/** Lists the indexes that the AHI cell always shows beside the AHI, each with its caption. */
const AHI_PARTS = [
  ["oai", "Obstructive"],
  ["cai", "Central"],
  ["hi", "Hypopnea"],
] as const;
const UNCLASSIFIED = ["uai", "Unclassified"] as const;

/** Resolves to a figure's number and unit as text, and whether its value is null. */
type Figure = { value: string; unit: string; empty: boolean };

/** Returns `name`'s value from `values` as a figure, with the metric's display unit and rounding. */
function buildFigure(values: Record<string, number | null>, name: string): Figure {
  const value = values[name] ?? null;

  return {
    ...formatMeasureParts(value, getNightsUnit(getNightsMetric(name), SummaryStep.Night)),
    empty: value === null,
  };
}

const VALUE = "text-3xl leading-none font-semibold tracking-tight";
const CAPTION = "text-xs text-muted-foreground";
const CELL = "flex items-start gap-2 tabular-nums";

/** Renders a figure's number and unit above its caption. */
function renderFigure({ value, unit, empty }: Figure, caption: string): React.JSX.Element {
  return (
    <span className="flex flex-col gap-1">
      {/* A unit that doesn't fit beside the number wraps under it. */}
      <span
        className={cn(
          VALUE,
          "flex flex-wrap items-baseline gap-x-1 lg:flex-nowrap lg:whitespace-nowrap",
          empty && "text-muted-foreground",
        )}
      >
        {value}
        {unit === "" ? null : (
          <span className="text-sm font-normal tracking-normal text-muted-foreground"> {unit}</span>
        )}
      </span>
      <span className={CAPTION}>{caption}</span>
    </span>
  );
}

/**
 * Renders the Last night card from the result of `summary.lastNight`. The title includes the
 * night's dates. A label beside the title shows the status of a pending, missing, or unused night.
 *
 * - An arrived night shows usage, AHI, leak P95, pressure P95, sessions, and the longest unbroken
 *   stretch. Beside the AHI, the obstructive, central, and hypopnea indexes appear in two columns
 *   of smaller type. When the unclassified apnea index is above 0, the cell shows it too, so the
 *   indexes add up to the AHI. The pressure P95 caption adds the median pressure. A figure whose
 *   value is null shows an en dash.
 * - On an arrived night with adjustments, the AHI figure shows the machine's AHI and the adjusted
 *   AHI, such as "6.0 / 5.6". `AdjustmentsPopover` lists the adjustments.
 * - A pending or missing night shows a message with its deadline in the home time zone.
 * - For an unused night, the card shows usage as `0h 00m` and a message that the machine recorded
 *   no use.
 */
export function LastNightCard({ lastNight }: { lastNight: LastNightSummary }): React.JSX.Element {
  const zone = useHomeZone();
  const titleId = useId();
  const values: Record<string, number | null> =
    lastNight.status === "arrived"
      ? lastNight.values
      : lastNight.status === "unused"
        ? { usage: 0 }
        : {};
  const adjustments = lastNight.status === "arrived" ? lastNight.adjustments : [];
  const read = (name: string): Figure => buildFigure(values, name);
  const ahi = read("ahi");
  const adjusted = read("adjusted_ahi");
  // Most nights have no unclassified apneas, so the card shows that index only when it is above 0.
  const parts = [...AHI_PARTS, ...((values["uai"] ?? 0) > 0 ? [UNCLASSIFIED] : [])];

  return (
    <section aria-labelledby={titleId}>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 id={titleId}>
              Last night <span className="font-normal">{formatNightLabel(lastNight.night)}</span>
            </h2>
          </CardTitle>
          <CardAction className="text-xs whitespace-nowrap text-muted-foreground">
            {STATUS_LABELS[lastNight.status]}
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {lastNight.status === "pending" ? (
            <p>
              Last night’s data hasn’t arrived yet. After {formatInstant(lastNight.deadline, zone)}{" "}
              the card shows it as missing.
            </p>
          ) : null}
          {lastNight.status === "missing" ? (
            <p>Last night’s data didn’t arrive by {formatInstant(lastNight.deadline, zone)}.</p>
          ) : null}
          {lastNight.status === "unused" ? <p>The machine recorded no use last night.</p> : null}
          {/* From 1024 px, each column is as wide as its figure, plus an equal share of the
              leftover width. */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-x-6 lg:grid-cols-[repeat(6,auto)]">
            <div className={cn(CELL, "col-span-2 sm:col-span-1")}>
              {renderFigure(read("usage"), "Usage")}
            </div>
            {/* On a phone, the indexes wrap under the AHI when one line is too narrow for the AHI
                and the indexes. */}
            <div
              className={cn(
                CELL,
                "col-span-2 flex-wrap gap-x-6 sm:col-span-3 sm:flex-nowrap lg:col-span-1",
              )}
            >
              {adjustments.length === 0 ? (
                renderFigure(ahi, "AHI")
              ) : (
                <span className="flex flex-col gap-1">
                  <span
                    className={cn(VALUE, "flex items-baseline gap-2 font-normal whitespace-nowrap")}
                  >
                    <strong className="font-semibold">{ahi.value}</strong>
                    <span className="text-muted-foreground">/</span>
                    <span className={adjusted.empty ? "text-muted-foreground" : undefined}>
                      {adjusted.value}
                    </span>
                  </span>
                  <span className={cn(CAPTION, "flex items-center gap-1")}>
                    AHI / adjusted
                    <AdjustmentsPopover
                      adjusted={adjusted.empty ? null : adjusted.value}
                      adjustments={adjustments}
                      machine={ahi.value}
                      night={lastNight.night}
                    />
                  </span>
                </span>
              )}
              {/* Shows the indexes in two columns. Two rows are about as tall as the AHI and its
                  caption. */}
              <span className="grid grid-cols-[repeat(2,auto)] gap-x-4 text-lg leading-6">
                {parts.map(([name, caption]) => {
                  const { value, empty } = read(name);

                  return (
                    <span className="whitespace-nowrap" key={name}>
                      <span className={empty ? "text-muted-foreground" : undefined}>{value}</span>{" "}
                      <span className={CAPTION}>{caption}</span>
                    </span>
                  );
                })}
              </span>
            </div>
            <div className={CELL}>{renderFigure(read("leak_p95"), "Leak P95")}</div>
            <div className={CELL}>
              {renderFigure(
                read("mask_pressure_p95"),
                `Pressure P95 · median ${read("mask_pressure_p50").value}`,
              )}
            </div>
            <div className={CELL}>{renderFigure(read("sessions"), "Sessions")}</div>
            <div className={CELL}>
              {renderFigure(read("longest_stretch"), "Longest unbroken stretch")}
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
