import type { Meta, StoryObj } from "@storybook/react-vite";
import { Tab, TabList, TabPanel, TabPanels, Tabs } from "../../../src/ui/aria/Tabs.tsx";

const meta = { component: Tabs } satisfies Meta<typeof Tabs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Tabs>
      <TabList aria-label="Results">
        <Tab id="rows">Rows</Tab>
        <Tab id="history">History</Tab>
        <Tab id="sql" isDisabled>
          SQL
        </Tab>
      </TabList>
      <TabPanels>
        <TabPanel id="rows">Rows panel</TabPanel>
        <TabPanel id="history">History panel</TabPanel>
        <TabPanel id="sql">SQL panel</TabPanel>
      </TabPanels>
    </Tabs>
  ),
};
