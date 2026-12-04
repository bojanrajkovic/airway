import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../../src/ui/aria/Button.tsx";
import { Dialog, DialogTrigger, Heading } from "../../../src/ui/aria/Dialog.tsx";
import { Modal } from "../../../src/ui/aria/Modal.tsx";

const meta = { component: Dialog } satisfies Meta<typeof Dialog>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Open: Story = {
  render: () => (
    <DialogTrigger defaultOpen>
      <Button variant="secondary">Delete note</Button>
      <Modal isDismissable>
        <Dialog>
          {({ close }) => (
            <>
              <Heading slot="title">Delete this note?</Heading>
              <p>Sam’s note about the new cushion goes away for everyone.</p>
              <Button onPress={close} variant="secondary">
                Cancel
              </Button>{" "}
              <Button onPress={close}>Delete</Button>
            </>
          )}
        </Dialog>
      </Modal>
    </DialogTrigger>
  ),
};
