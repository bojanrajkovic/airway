import { Tab, TabList, TabPanel, TabPanels, Tabs } from "../ui/aria/Tabs.tsx";
import styles from "./SidePanel.module.css";

/** Resolves to the ID of one of the side panel's tabs. */
export type PanelTab = "rows" | "history";

/** Resolves to the tab that the side panel shows and the function that receives a new tab. */
export type SidePanelProps = { tab: PanelTab; onTabChange: (tab: PanelTab) => void };

/** Renders the Rows and History tabs beside the explorer's results, with `tab` selected. */
export function SidePanel({ tab, onTabChange }: SidePanelProps): React.JSX.Element {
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
          <p className={styles.placeholder}>
            Click a chart bucket or a results row to list its rows here.
          </p>
        </TabPanel>
        <TabPanel id="history">
          <p className={styles.placeholder}>The queries you run appear here.</p>
        </TabPanel>
      </TabPanels>
    </Tabs>
  );
}
