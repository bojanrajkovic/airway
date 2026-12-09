import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { RunState, type RunStateProps } from "../../src/explore/RunState.tsx";

const ERROR = new Error("canceling statement due to statement timeout");

/** Returns a run with `data` and `error`. Its "Try again" never finishes. */
const runOf = (data: string | undefined, error: Error | null): RunStateProps<string>["run"] => ({
  data,
  error,
  isFetching: false,
  refetch: async () => await new Promise<never>(() => undefined),
});

const meta = {
  component: RunState<string>,
  args: {
    noun: "query",
    run: runOf(undefined, null),
    children: (result) => <p>{result}</p>,
  },
} satisfies Meta<typeof RunState<string>>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The first run is in progress. */
export const Running: Story = {};

/** The first run failed, so there's no result to show. */
export const Failed: Story = {
  args: { run: runOf(undefined, ERROR) },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("heading", { name: "Couldn’t run the query" })).toBeVisible();
  },
};

/** A later run failed, and the last result stays under the error. */
export const FailedAgain: Story = {
  args: { run: runOf("The last result", ERROR) },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("alert")).toHaveTextContent("Couldn’t run the query again.");
    await expect(canvas.getByText("The last result")).toBeVisible();
  },
};

/** The SQL view's wording. */
export const FailedAgainStatement: Story = {
  args: { noun: "statement", run: runOf("The last result", ERROR) },
};
