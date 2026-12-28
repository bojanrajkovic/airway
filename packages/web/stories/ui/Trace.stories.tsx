import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "../../src/ui/Trace.tsx";

const meta = {
  component: Trace,
  args: {
    children: (
      <>
        <TraceLine>
          <TraceTitle>Machine’s AHI</TraceTitle>
          <TraceDescription>6.0</TraceDescription>
        </TraceLine>
        <TraceCollapsible>
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceTitle>Hose disconnected</TraceTitle>
              <TraceDescription>−3 events, −4 min</TraceDescription>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>Three unclassified apneas</TraceCollapsibleContent>
        </TraceCollapsible>
      </>
    ),
  },
} satisfies Meta<typeof Trace>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Three unclassified apneas")).not.toBeVisible();
  },
};

export const Open: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /Hose disconnected/v }));
    await expect(canvas.getByText("Three unclassified apneas")).toBeVisible();
  },
};
