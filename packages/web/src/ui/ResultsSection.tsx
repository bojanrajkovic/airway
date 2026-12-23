import { formatInstant, formatNumber, formatShortNightLabel } from "../lib/format.ts";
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
 * - `outdated` is the message of the "Outdated." banner, or null for a current result.
 * - `truncated` is the message of the "Truncated." banner, or null for a complete result.
 * - `charts` renders between the two banners, and `children` is the table.
 */
type ResultsSectionProps = {
  titleId: string;
  summary: string | null;
  ranAt: Temporal.Instant;
  count: number;
  noun: "row" | "group";
  outdated: string | null;
  truncated: string | null;
  charts: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Renders a results area from top to bottom:
 *
 * - a header line that says when the run happened and how large the result is;
 * - the "Outdated." banner, when the result is outdated;
 * - the charts;
 * - the "Truncated." banner, when the server truncated the result;
 * - the table.
 */
export function ResultsSection({
  titleId,
  summary,
  ranAt,
  count,
  noun,
  outdated,
  truncated,
  charts,
  children,
}: ResultsSectionProps): React.JSX.Element {
  const zone = useHomeZone();
  const ranDate = formatShortNightLabel(ranAt.toZonedDateTimeISO(zone).toPlainDate());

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
      {outdated === null ? null : (
        <p className={styles.banner}>
          <strong>Outdated.</strong> <span>{outdated}</span>
        </p>
      )}
      {charts}
      {truncated === null ? null : (
        <p className={styles.banner}>
          <strong>Truncated.</strong> <span>{truncated}</span>
        </p>
      )}
      {children}
    </section>
  );
}
