import { SummaryStep, type LastNightSummary } from "@airway/contract/api/summary";
import { useId, useRef } from "react";
import { formatInstant, formatNightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { AdjustmentsPopover } from "./AdjustmentsPopover.tsx";
import styles from "./LastNightCard.module.css";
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

/** Renders a figure's number and unit above its caption. */
function renderFigure({ value, unit, empty }: Figure, caption: string): React.JSX.Element {
  const classes = [styles.value, empty ? styles.empty : ""];

  return (
    <span className={styles.figure}>
      <span className={classes.join(" ")}>
        {value}
        {unit === "" ? null : <span className={styles.unit}> {unit}</span>}
      </span>
      <span className={styles.caption}>{caption}</span>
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
  const ahiFigure = useRef<HTMLSpanElement>(null);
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
    <section aria-labelledby={titleId} className={styles.card}>
      <div className={styles.head}>
        <h2 className={styles.title} id={titleId}>
          Last night <span className={styles.night}>{formatNightLabel(lastNight.night)}</span>
        </h2>
        <span className={styles.status}>{STATUS_LABELS[lastNight.status]}</span>
      </div>
      {lastNight.status === "pending" ? (
        <p className={styles.message}>
          Last night’s data hasn’t arrived yet. After {formatInstant(lastNight.deadline, zone)} the
          card shows it as missing.
        </p>
      ) : null}
      {lastNight.status === "missing" ? (
        <p className={styles.message}>
          Last night’s data didn’t arrive by {formatInstant(lastNight.deadline, zone)}.
        </p>
      ) : null}
      {lastNight.status === "unused" ? (
        <p className={styles.message}>The machine recorded no use last night.</p>
      ) : null}
      <div className={styles.grid}>
        <div className={`${styles.cell} ${styles.wide}`}>
          {renderFigure(read("usage"), "Usage")}
        </div>
        <div className={`${styles.cell} ${styles.ahi}`}>
          {adjustments.length === 0 ? (
            renderFigure(ahi, "AHI")
          ) : (
            <span className={styles.figure} ref={ahiFigure}>
              <span className={styles.split}>
                <strong>{ahi.value}</strong>
                <span className={styles.empty}>/</span>
                <span className={adjusted.empty ? styles.empty : undefined}>{adjusted.value}</span>
              </span>
              <span className={`${styles.caption} ${styles.adjusted}`}>
                AHI / adjusted
                <AdjustmentsPopover
                  adjusted={adjusted.empty ? null : adjusted.value}
                  adjustments={adjustments}
                  anchor={ahiFigure}
                  machine={ahi.value}
                  night={lastNight.night}
                />
              </span>
            </span>
          )}
          <span className={styles.parts}>
            {parts.map(([name, caption]) => {
              const { value, empty } = read(name);

              return (
                <span className={styles.part} key={name}>
                  <span className={empty ? styles.empty : undefined}>{value}</span>{" "}
                  <span className={styles.caption}>{caption}</span>
                </span>
              );
            })}
          </span>
        </div>
        <div className={styles.rule} />
        <div className={`${styles.cell} ${styles.joined}`}>
          {renderFigure(read("leak_p95"), "Leak P95")}
        </div>
        <div className={`${styles.cell} ${styles.joined}`}>
          {renderFigure(
            read("mask_pressure_p95"),
            `Pressure P95 · median ${read("mask_pressure_p50").value}`,
          )}
        </div>
        <div className={styles.cell}>{renderFigure(read("sessions"), "Sessions")}</div>
        <div className={styles.cell}>
          {renderFigure(read("longest_stretch"), "Longest unbroken stretch")}
        </div>
      </div>
    </section>
  );
}
