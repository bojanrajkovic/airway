import type { HistoryEntryView } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { formatCell, formatNumber } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "../ui/aria/Button.tsx";
import { GridList, GridListItem } from "../ui/aria/GridList.tsx";
import styles from "./History.module.css";
import { summarizeSpec } from "./labels.ts";

/**
 * Resolves to the runs that the list shows, newest first, and the function that opens a run's short
 * link. `onOlder` loads the next page and is null when the list already shows the oldest run.
 * `loadingOlder` is true while the next page loads.
 */
export type HistoryProps = {
  entries: HistoryEntryView[];
  onOpen: (code: string) => void;
  onOlder: (() => void) | null;
  loadingOlder: boolean;
};

/** Returns `summarizeSpec` of a builder query, or the first line of a SQL statement. */
const summaryOf = ({ target }: HistoryEntryView, zone: string): string =>
  target.kind === ShortLinkKind.Spec
    ? summarizeSpec(target.spec, zone)
    : (target.text.trim().split("\n")[0] ?? "");

/**
 * Renders the query history: who ran each query and when, whether it came from the builder or SQL,
 * a summary, the row count, and the short link. Selecting a run calls `onOpen` with its code. An
 * "Older runs" button under the list calls `onOlder`.
 */
export function History({
  entries,
  onOpen,
  onOlder,
  loadingOlder,
}: HistoryProps): React.JSX.Element {
  const zone = useHomeZone();

  return (
    <div className={styles.history}>
      <p className={styles.intro}>
        Runs by people and agents, newest first. Select a run to open its query.
      </p>
      <GridList
        aria-label="Query history"
        items={entries}
        layout="stack"
        onAction={(key) => {
          const entry = entries.find(({ id }) => id === key);

          if (entry !== undefined) {
            onOpen(entry.shortCode);
          }
        }}
        renderEmptyState={() => <p className={styles.intro}>Nobody has run a query yet.</p>}
      >
        {(entry) => (
          <GridListItem id={entry.id} textValue={summaryOf(entry, zone)}>
            <span className={styles.top}>
              <span>
                <span className={styles.who}>{formatAuthorLabel(entry.author)}</span>{" "}
                <span className={styles.meta}>{formatCell(entry.ranAt, undefined, zone)}</span>
              </span>
              <span className={styles.kind}>
                {entry.target.kind === ShortLinkKind.Spec ? "Builder" : "SQL"}
              </span>
            </span>
            <span className={entry.target.kind === ShortLinkKind.Spec ? styles.line : styles.sql}>
              {summaryOf(entry, zone)}
            </span>
            <span className={styles.meta}>
              {formatNumber(entry.rowCount, 0)} {entry.rowCount === 1 ? "row" : "rows"} ·{" "}
              <span className={styles.code}>/s/{entry.shortCode}</span>
              {entry.truncated ? (
                <>
                  {" · "}
                  <span className={styles.truncated}>truncated</span>
                </>
              ) : null}
            </span>
          </GridListItem>
        )}
      </GridList>
      {onOlder === null ? null : (
        <Button isDisabled={loadingOlder} onPress={onOlder} variant="secondary">
          {loadingOlder ? "Loading older runs…" : "Older runs"}
        </Button>
      )}
    </div>
  );
}
