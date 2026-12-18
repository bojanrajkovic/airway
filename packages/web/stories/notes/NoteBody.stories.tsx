import type { Meta, StoryObj } from "@storybook/react-vite";
import { NoteBody } from "../../src/notes/NoteBody.tsx";

const meta = {
  component: NoteBody,
  args: {
    body: "Robin had a cold for about **four nights**.\n\n- Humidity went from 3 to 4.\n- See the [humidifier guide](https://example.com).",
  },
} satisfies Meta<typeof NoteBody>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows the whole note with its Markdown formatting. */
export const Body: Story = {};

/** Shows the text alone, as a row in the notes list does. */
export const Excerpt: Story = { args: { excerpt: true } };

/** Shows a Markdown table with two right-aligned columns. */
export const Table: Story = {
  args: {
    body: "Robin's settings after the visit:\n\n| Setting | Before | After |\n| --- | ---: | ---: |\n| Humidity | 3 | 4 |\n| Ramp time | 20 min | 10 min |\n| EPR | 2 | 3 |\n\nThe ramp change made the first hour easier.",
  },
};
