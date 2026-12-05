import { Tab, TabList, TabPanel, TabPanels, Tabs } from "../ui/aria/Tabs.tsx";
import styles from "./SidePanel.module.css";

/** Renders the Rows and History tabs beside the explorer's results. */
export function SidePanel(): React.JSX.Element {
  return (
    <Tabs>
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
