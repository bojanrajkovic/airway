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
