import { readFileSync } from "node:fs";
import Color from "colorjs.io";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

// tokens.css has airway's own colors, and base.css has the surfaces from shadcn's theme.
const FILES = ["tokens.css", "base.css"].map(
  (name) => new URL(`../../src/styles/${name}`, import.meta.url),
);

type Scheme = "light" | "dark";

/** Reads each scheme's `--` variables from the stylesheets. Dark values override light ones. */
function readTokens(): Record<Scheme, Map<string, string>> {
  const light = new Map<string, string>();
  const dark = new Map<string, string>();

  for (const file of FILES) {
    const root = postcss.parse(readFileSync(file, "utf8"));

    root.walkAtRules("media", (media) => {
      if (media.params.includes("prefers-color-scheme: dark")) {
        media.walkDecls(/^--/v, ({ prop, value }) => {
          dark.set(prop, value);
        });
        media.remove();
      }
    });
    root.walkDecls(/^--/v, ({ prop, value }) => {
      light.set(prop, value);
    });
  }

  return { light, dark: new Map([...light, ...dark]) };
}

const COLORS = [
  "--color-marker-glyph",
  "--color-event-obstructive",
  "--color-event-central",
  "--color-event-hypopnea",
  "--color-event-unclassified",
  ...Array.from({ length: 10 }, (_, index) => `--color-series-${String(index + 1)}`),
];
// A chart is on the page or in a card.
const SURFACES = ["--background", "--card"];

// WCAG AA requires 3:1 for icons and chart lines.
//
// The list has only airway's own colors, because the text, border, and focus colors come from
// shadcn's stock theme. It leaves out colors that are faint on purpose: each marker line ends at a glyph
// that the list includes, and the lowest heatmap steps are close to the surface's color.
const PAIRS = COLORS.flatMap((fg) => SURFACES.map((bg) => ({ fg, bg })));

describe.each(["light", "dark"] as const)("%s tokens", (scheme) => {
  const tokens = readTokens()[scheme];

  it.each(PAIRS)("$fg on $bg meets 3:1", ({ fg, bg }) => {
    const ratio = Color.contrast(
      new Color(tokens.get(fg) ?? fg),
      new Color(tokens.get(bg) ?? bg),
      "WCAG21",
    );

    expect(ratio).toBeGreaterThanOrEqual(3);
  });
});
