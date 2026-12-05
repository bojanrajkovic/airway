import type { QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { EmptyState } from "../ui/EmptyState.tsx";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import { RowsPanel } from "./RowsPanel.tsx";
import { RunResults } from "./RunResults.tsx";
import type { Selection } from "./selection.ts";
import { SidePanel, type PanelTab } from "./SidePanel.tsx";

/** Resolves to the query that the page runs, or null when the link has no query. */
export type ExplorerPageProps = { spec: QuerySpec | null };

/**
 * Renders the explorer's layout with an empty editor area. The results area runs `spec` and shows
 * its results, or shows the "No results yet" empty state when `spec` is null. A click on a chart
 * point or a table row selects a group and shows the Rows tab. Below 1024 px, the selection also
 * opens the side panel. The History tab lists the queries that people and agents ran, newest
 * first.
 */
export function ExplorerPage({ spec }: ExplorerPageProps): React.JSX.Element {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tab, setTab] = useState<PanelTab>("rows");
  const [panelOpen, setPanelOpen] = useState(false);

  return (
    <ExplorerLayout
      actions={null}
      editor={null}
      onPanelOpenChange={setPanelOpen}
      panel={
        <SidePanel
          history={<HistoryPanel />}
          onTabChange={setTab}
          rows={
            spec === null || selection === null ? null : (
              // A new selection remounts the panel, which lists its first rows again.
              <RowsPanel
                key={`${String(selection.group.rank)} ${selection.bucket?.toString() ?? ""}`}
                selection={selection}
                spec={spec}
              />
            )
          }
          tab={tab}
        />
      }
      panelOpen={panelOpen}
      results={
        spec === null ? (
          <EmptyState title="No results yet">
            Choose a dataset, what to calculate, and which nights, then press Run. A chart for each
            calculation and the results table appear here.
          </EmptyState>
        ) : (
          <RunResults
            onSelect={(next) => {
              setSelection(next);
              setTab("rows");
              setPanelOpen(true);
            }}
            selection={selection}
            spec={spec}
          />
        )
      }
    />
  );
}
