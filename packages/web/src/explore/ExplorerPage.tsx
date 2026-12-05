import { EmptyState } from "../ui/EmptyState.tsx";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { SidePanel } from "./SidePanel.tsx";

/** Renders the explorer's layout with an empty editor area and the "No results yet" empty state. */
export function ExplorerPage(): React.JSX.Element {
  return (
    <ExplorerLayout
      actions={null}
      editor={null}
      panel={<SidePanel />}
      results={
        <EmptyState title="No results yet">
          Choose a dataset, what to calculate, and which nights, then press Run. A chart for each
          calculation and the results table appear here.
        </EmptyState>
      }
    />
  );
}
