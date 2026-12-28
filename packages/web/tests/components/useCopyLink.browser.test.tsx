import { afterEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useCopyLink } from "../../src/components/useCopyLink.ts";

/** Renders a button that copies `text` and shows the hook's message beside it. */
function Copier({ text }: { text: string }): React.JSX.Element {
  const { message, copy } = useCopyLink();

  return (
    <>
      <button
        onClick={() => {
          copy(text);
        }}
        type="button"
      >
        Copy
      </button>
      <span>{message}</span>
    </>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("copies the text and shows Link copied", async () => {
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await render(<Copier text="https://airway.example/s/abcdefghjk" />);

  await screen.getByRole("button", { name: "Copy" }).click();

  await expect.element(screen.getByText("Link copied")).toBeVisible();
  expect(write).toHaveBeenCalledWith("https://airway.example/s/abcdefghjk");
});

it("shows Couldn’t copy the link when the clipboard write fails", async () => {
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("Denied"));
  const screen = await render(<Copier text="https://airway.example/s/abcdefghjk" />);

  await screen.getByRole("button", { name: "Copy" }).click();

  await expect.element(screen.getByText("Couldn’t copy the link")).toBeVisible();
});

it("clears the message 4 s after the copy", async () => {
  vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const screen = await render(<Copier text="https://airway.example/s/abcdefghjk" />);

  await screen.getByRole("button", { name: "Copy" }).click();
  await expect.element(screen.getByText("Link copied")).toBeVisible();
  await vi.advanceTimersByTimeAsync(4000);

  await expect.element(screen.getByText("Link copied")).not.toBeInTheDocument();
});
