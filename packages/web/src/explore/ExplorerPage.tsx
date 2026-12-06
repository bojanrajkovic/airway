import type { QuerySpec } from "@airway/contract/query/spec";
import { EmptyState } from "../ui/EmptyState.tsx";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { RunResults } from "./RunResults.tsx";
import { SidePanel } from "./SidePanel.tsx";

/** Resolves to the query that the page runs, or null when the link has no query. */
export type ExplorerPageProps = { spec: QuerySpec | null };

/**
 * Renders the explorer's layout with an empty editor area. The results area runs `spec` and shows
 * its results, or shows the "No results yet" empty state when `spec` is null.
 */
export function ExplorerPage({ spec }: ExplorerPageProps): React.JSX.Element {
  return (
    <ExplorerLayout
      actions={null}
      editor={null}
      panel={<SidePanel />}
      results={
        spec === null ? (
          <EmptyState title="No results yet">
            Choose a dataset, what to calculate, and which nights, then press Run. A chart for each
            calculation and the results table appear here.
          </EmptyState>
        ) : (
          <RunResults spec={spec} />
        )
      }
    />
  );
}
