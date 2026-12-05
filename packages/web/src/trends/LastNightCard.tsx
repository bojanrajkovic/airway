import { SummaryStep, type LastNightSummary } from "@airway/contract/api/summary";
import { useId } from "react";
import { formatInstant, nightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import styles from "./LastNightCard.module.css";
import { measureParts, nightsUnit } from "./series.ts";
import { nightsMetric } from "./tiles.ts";

/** Maps each status to the label beside the card's title. An arrived night's label is empty. */
const STATUS_LABELS: Record<LastNightSummary["status"], string> = {
  arrived: "",
  pending: "Pending",
  missing: "Missing",
  unused: "Not used",
};

/** Resolves to a figure's number and unit as text, and whether its value is null. */
type Figure = { value: string; unit: string; empty: boolean };

/** Returns `name`'s value from `values` as a figure, with the metric's display unit and rounding. */
function figure(values: Record<string, number | null>, name: string): Figure {
  const value = values[name] ?? null;

  return {
    ...measureParts(value, nightsUnit(nightsMetric(name), SummaryStep.Night)),
    empty: value === null,
  };
}

/** Renders a figure's number and unit above its caption. A secondary figure's number uses the regular font weight. */
function figureSpan(
  { value, unit, empty }: Figure,
  caption: string,
  secondary: boolean,
): React.JSX.Element {
  const classes = [styles.value, secondary ? styles.secondary : "", empty ? styles.empty : ""];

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
 *   stretch. The AHI cell adds the obstructive, central, and hypopnea indexes, and the pressure P95
 *   caption adds the median pressure. A figure whose value is null shows an en dash.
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
  const read = (name: string): Figure => figure(values, name);

  return (
    <section aria-labelledby={titleId} className={styles.card}>
      <div className={styles.head}>
        <h2 className={styles.title} id={titleId}>
          Last night <span className={styles.night}>{nightLabel(lastNight.night)}</span>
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
          {figureSpan(read("usage"), "Usage", false)}
        </div>
        <div className={`${styles.cell} ${styles.wide}`}>
          {figureSpan(read("ahi"), "AHI", false)}
          <span aria-hidden="true" className={styles.slash}>
            /
          </span>
          {figureSpan(read("oai"), "Obstructive", true)}
          <span aria-hidden="true" className={styles.slash}>
            /
          </span>
          {figureSpan(read("cai"), "Central", true)}
          <span aria-hidden="true" className={styles.slash}>
            /
          </span>
          {figureSpan(read("hi"), "Hypopnea", true)}
        </div>
        <div className={styles.cell}>{figureSpan(read("leak_p95"), "Leak P95", false)}</div>
        <div className={styles.cell}>
          {figureSpan(
            read("mask_pressure_p95"),
            `Pressure P95 · median ${read("mask_pressure_p50").value}`,
            false,
          )}
        </div>
        <div className={styles.cell}>{figureSpan(read("sessions"), "Sessions", false)}</div>
        <div className={styles.cell}>
          {figureSpan(read("longest_stretch"), "Longest unbroken stretch", false)}
        </div>
      </div>
    </section>
  );
}
