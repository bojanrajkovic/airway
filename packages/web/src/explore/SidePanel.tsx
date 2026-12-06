import { EmptyState } from "../ui/EmptyState.tsx";
import { Tab, TabList, TabPanel, TabPanels, Tabs } from "../ui/aria/Tabs.tsx";

/** Resolves to the ID of one of the side panel's tabs. */
export type PanelTab = "rows" | "history";

/**
 * Resolves to the tab that the side panel shows, the function that receives a new tab, and the
 * content of the Rows and History tabs. `rows` is null before anything is selected.
 */
export type SidePanelProps = {
  tab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  rows: React.ReactNode;
  history: React.ReactNode;
};

/** Renders the Rows and History tabs beside the explorer's results, with `tab` selected. */
export function SidePanel({ tab, onTabChange, rows, history }: SidePanelProps): React.JSX.Element {
  return (
    <Tabs
      onSelectionChange={(key) => {
        onTabChange(key === "history" ? "history" : "rows");
      }}
      selectedKey={tab}
    >
      <TabList aria-label="Rows and history">
        <Tab id="rows">Rows</Tab>
        <Tab id="history">History</Tab>
      </TabList>
      <TabPanels>
        <TabPanel id="rows">
          {rows ?? (
            <EmptyState title="Select a chart point or a group">
              The rows that match your selection appear here. Each row links to the waveform viewer.
            </EmptyState>
          )}
        </TabPanel>
        <TabPanel id="history">{history}</TabPanel>
      </TabPanels>
    </Tabs>
  );
}
