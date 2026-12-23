import type { QuerySpec } from "@airway/contract/query/spec";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { formatErrorText, buildRunOptions } from "./queries.ts";
import { Rows } from "./Rows.tsx";
import { buildRowsSelection } from "./rows.ts";
import styles from "./Rows.module.css";
import type { Selection } from "./selection.ts";

/** Resolves to the query that produced the selection, and the selected group and bucket. */
type RowsPanelProps = { spec: QuerySpec; selection: Selection };

/**
 * Loads the selection's rows through `query.rows` and renders them. It reads `spec`'s result from
 * the cache that the results area fills, and sends the result's nights and step so the rows come
 * from the charted buckets.
 */
export function RowsPanel({ spec, selection }: RowsPanelProps): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const run = useQuery(buildRunOptions(api, spec), api.queryClient);
  const input = run.data === undefined ? skipToken : buildRowsSelection(spec, run.data, selection);
  const rows = useQuery(api.trpc.query.rows.queryOptions(input), api.queryClient);

  if (rows.isError) {
    return (
      <p className={styles.summary} role="alert">
        Couldn’t load the rows: {formatErrorText(rows.error)}
      </p>
    );
  }

  if (run.data === undefined || rows.data === undefined) {
    return (
      <p aria-busy="true" aria-live="polite" className={styles.summary}>
        Loading rows…
      </p>
    );
  }

  return <Rows result={run.data} rows={rows.data} selection={selection} spec={spec} />;
}
