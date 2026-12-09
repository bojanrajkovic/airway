import { formatInstant, formatNumber, shortNightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import styles from "./ResultsSection.module.css";

/**
 * Resolves to the parts of a results area that the builder and the SQL view share.
 *
 * - `titleId` is the id of the section's title.
 * - `summary` follows "Results" in the title, such as the step and the nights. Null leaves the
 *   title as "Results".
 * - `ranAt` is when the query or statement ran.
 * - `count` and `noun` are the result's size, such as 12 and "row".
 * - `truncated` is the message of the "Truncated." banner, or null for a complete result.
 * - `charts` renders between the header and the banner, and `children` is the table.
 */
export type ResultsSectionProps = {
  titleId: string;
  summary: string | null;
  ranAt: Temporal.Instant;
  count: number;
  noun: "row" | "group";
  truncated: string | null;
  charts: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Renders a results area from top to bottom: a header line that says when the run happened and
 * how large the result is, the charts, a banner when the server truncated the result, and the
 * table.
 */
export function ResultsSection({
  titleId,
  summary,
  ranAt,
  count,
  noun,
  truncated,
  charts,
  children,
}: ResultsSectionProps): React.JSX.Element {
  const zone = useHomeZone();
  const ranDate = shortNightLabel(ranAt.toZonedDateTimeISO(zone).toPlainDate());

  return (
    <section aria-labelledby={titleId} className={styles.results}>
      <div className={styles.header}>
        <h2 className={styles.title} id={titleId}>
          <strong>Results</strong>
          {summary === null ? null : ` · ${summary}`}
        </h2>
        <p className={styles.ran}>
          Ran {ranDate} at {formatInstant(ranAt, zone)} · {formatNumber(count, 0)}{" "}
          {count === 1 ? noun : `${noun}s`}
        </p>
      </div>
      {charts}
      {truncated === null ? null : (
        <p className={styles.truncated}>
          <strong>Truncated.</strong> <span>{truncated}</span>
        </p>
      )}
      {children}
    </section>
  );
}
