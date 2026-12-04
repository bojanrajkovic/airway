import type { Meta, StoryObj } from "@storybook/react-vite";
import { Cell, Column, Row, Table, TableBody, TableHeader } from "../../../src/ui/aria/Table.tsx";

const NIGHTS = [
  { id: "mon", night: "Mon 3", ahi: "2.1", usage: "7h 12m" },
  { id: "tue", night: "Tue 4", ahi: "3.4", usage: "6h 48m" },
  { id: "wed", night: "Wed 5", ahi: "1.8", usage: "7h 30m" },
];

const meta = {
  component: Table,
  render: (args) => (
    <Table aria-label="Nights" {...args}>
      <TableHeader>
        <Column isRowHeader>Night</Column>
        <Column>AHI</Column>
        <Column>Usage</Column>
      </TableHeader>
      <TableBody items={NIGHTS}>
        {(night) => (
          <Row>
            <Cell>{night.night}</Cell>
            <Cell>{night.ahi}</Cell>
            <Cell>{night.usage}</Cell>
          </Row>
        )}
      </TableBody>
    </Table>
  ),
} satisfies Meta<typeof Table>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Selectable: Story = {
  args: { selectionMode: "multiple", defaultSelectedKeys: ["tue"] },
};
