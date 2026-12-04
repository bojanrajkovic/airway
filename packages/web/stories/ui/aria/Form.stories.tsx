import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../../src/ui/aria/Button.tsx";
import { Form } from "../../../src/ui/aria/Form.tsx";
import { NumberField } from "../../../src/ui/aria/NumberField.tsx";
import { TextField } from "../../../src/ui/aria/TextField.tsx";

const meta = { component: Form } satisfies Meta<typeof Form>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NoteForm: Story = {
  render: () => (
    <Form
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <TextField isRequired label="Title" name="title" placeholder="What happened" />
      <NumberField label="Pressure" name="pressure" defaultValue={10} />
      <Button type="submit">Save note</Button>
    </Form>
  ),
};
