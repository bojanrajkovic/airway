import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "../components/EmptyState.tsx";

/** Resolves to the ID of one of the side panel's tabs. */
export type PanelTab = "rows" | "history";

/**
 * Resolves to the tab that the side panel shows, the function that receives a new tab, and the
 * content of the Rows and History tabs. `rows` is null before anything is selected.
 */
type SidePanelProps = {
  tab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  rows: React.ReactNode;
  history: React.ReactNode;
};

/** Renders the Rows and History tabs beside the explorer's results, with `tab` selected. */
export function SidePanel({ tab, onTabChange, rows, history }: SidePanelProps): React.JSX.Element {
  return (
    <Tabs
      onValueChange={(value) => {
        onTabChange(value === "history" ? "history" : "rows");
      }}
      value={tab}
    >
      <TabsList aria-label="Rows and history">
        <TabsTrigger value="rows">Rows</TabsTrigger>
        <TabsTrigger value="history">History</TabsTrigger>
      </TabsList>
      <TabsContent value="rows">
        {rows ?? (
          <EmptyState title="Select a chart point or a group">
            The rows that match your selection appear here. Each row links to the waveform viewer.
          </EmptyState>
        )}
      </TabsContent>
      <TabsContent value="history">{history}</TabsContent>
    </Tabs>
  );
}
