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

/** Renders `body` with the changes since `before` marked. Returns the HTML without the attributes that node-htmldiff adds. */
async function renderChanges(before: string, body: string): Promise<string> {
  const { container } = await render(<NoteBody body={body} before={before} />);

  return (container.firstElementChild?.innerHTML ?? "")
    .replaceAll(/ data-(?:operation-index|diff-node)="\w+"/gv, "")
    .replaceAll("\n", "");
}

it.each([
  [
    "changed words",
    "Humidifier **up a step**.",
    "Humidifier **at 5**. No fever.",
    "<p>Humidifier <strong><del>up a step</del><ins>at 5</ins></strong>.<ins> No fever.</ins></p>",
  ],
  [
    "an added list item",
    "- saline",
    "- saline\n- rest",
    "<ul><li>saline</li><li><ins>rest</ins></li></ul>",
  ],
  [
    "a paragraph that became a list",
    "Saline and rest.",
    "- Saline\n- Rest",
    "<p></p><ul><li>Saline<del> and rest.</del><p></p></li><li><ins>Rest</ins></li></ul>",
  ],
  ["no change", "~~Old~~ mask.", "~~Old~~ mask.", "<p><del>Old</del> mask.</p>"],
])("marks %s", async (_, before, body, expected) => {
  expect(await renderChanges(before, body)).toBe(expected);
});

it("marks a table row that an edit added", async () => {
  const table = "| Night | Mask |\n| --- | --- |\n| 12 | full |";
  const screen = await render(<NoteBody body={`${table}\n| 14 | nasal |`} before={table} />);

  expect(screen.container.querySelectorAll("tbody tr")).toHaveLength(2);
  expect([...screen.container.querySelectorAll("ins")].map((one) => one.textContent)).toEqual([
    "14",
    "nasal",
  ]);
});

it("drops raw HTML and unsafe links from the earlier text too", async () => {
  const screen = await render(
    <NoteBody
      body="Safe."
      before='<img src="x" onerror="window.hostile = true"> [bad](javascript:alert(1)) Safe.'
    />,
  );

  await expect.element(screen.getByText("Safe.", { exact: false })).toBeVisible();
  expect(screen.container.querySelector("img")).toBeNull();
  expect(screen.container.innerHTML).not.toMatch(/javascript/v);
});
