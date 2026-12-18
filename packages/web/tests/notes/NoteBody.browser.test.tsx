import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { NoteBody } from "../../src/notes/NoteBody.tsx";

it.each([
  ["a script tag", "Before <script>window.hostile = true</script> after"],
  ["an image with onerror", 'Before <img src="x" onerror="window.hostile = true"> after'],
])("renders %s as inert text", async (_, body) => {
  const screen = await render(<NoteBody body={body} />);

  await expect.element(screen.getByText("Before", { exact: false })).toBeVisible();
  expect(screen.container.querySelector("script, img")).toBeNull();
  expect("hostile" in window).toBe(false);
});

it("drops a javascript: link target and adds rel=noreferrer to links", async () => {
  const screen = await render(
    <NoteBody body="[bad](javascript:alert(1)) and [good](https://example.com)" />,
  );

  const link = (name: string): HTMLAnchorElement | undefined =>
    [...screen.container.querySelectorAll("a")].find((one) => one.textContent === name);

  expect(link("bad")?.getAttribute("href")).not.toMatch(/javascript/v);
  expect(link("good")?.rel).toBe("noreferrer");
});

it("shows a remote image as its alt text", async () => {
  const screen = await render(
    <NoteBody body="See ![mask fit chart](https://example.com/fit.png)." />,
  );

  await expect.element(screen.getByText("See mask fit chart.")).toBeVisible();
  expect(screen.container.querySelector("img")).toBeNull();
});

it("renders a table", async () => {
  const screen = await render(
    <NoteBody body={"| Setting | Value |\n| --- | ---: |\n| Humidity | 4 |"} />,
  );

  await expect.element(screen.getByRole("table")).toBeVisible();
  await expect.element(screen.getByRole("cell", { name: "Humidity" })).toBeVisible();
});

it("drops an emoji that the excerpt cuts in half", async () => {
  // The 300th UTF-16 code unit is the first half of the emoji.
  const screen = await render(<NoteBody body={`${"x".repeat(299)}🫁 after`} excerpt />);

  expect(screen.container.textContent).toBe("x".repeat(299));
});
