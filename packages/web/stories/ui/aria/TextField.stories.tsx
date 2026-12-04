import type { Meta, StoryObj } from "@storybook/react-vite";
import { TextField } from "../../../src/ui/aria/TextField.tsx";

const meta = {
  component: TextField,
  args: { label: "Title", placeholder: "What happened" },
} satisfies Meta<typeof TextField>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const Filled: Story = { args: { defaultValue: "Mask leak after midnight" } };

export const WithDescription: Story = { args: { description: "Alex sees this title too." } };

export const Invalid: Story = { args: { isInvalid: true, errorMessage: "Add a title." } };

export const Disabled: Story = { args: { isDisabled: true } };
