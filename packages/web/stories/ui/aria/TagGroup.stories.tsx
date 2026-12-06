import type { Meta, StoryObj } from "@storybook/react-vite";
import { Tag, TagGroup } from "../../../src/ui/aria/TagGroup.tsx";

const meta = {
  component: TagGroup,
  args: { label: "Event types" },
  render: (args) => (
    <TagGroup {...args}>
      <Tag id="obstructive">Obstructive apnea</Tag>
      <Tag id="central">Central apnea</Tag>
      <Tag id="hypopnea">Hypopnea</Tag>
    </TagGroup>
  ),
} satisfies Meta<typeof TagGroup>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Tags: Story = {};

/** With `onRemove`, each tag has a × button. */
export const Removable: Story = { args: { onRemove: () => undefined } };
