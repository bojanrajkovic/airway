import { readFileSync } from "node:fs";
import Color from "colorjs.io";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const TOKENS = new URL("../../src/styles/tokens.css", import.meta.url);

type Scheme = "light" | "dark";

/** Reads each scheme's `--` variables from tokens.css. Dark values override light ones. */
function readTokens(): Record<Scheme, Map<string, string>> {
  const root = postcss.parse(readFileSync(TOKENS, "utf8"));
  const dark = new Map<string, string>();
  root.walkAtRules("media", (media) => {
    if (media.params.includes("prefers-color-scheme: dark")) {
      media.walkDecls(/^--/v, ({ prop, value }) => {
        dark.set(prop, value);
      });
      media.remove();
    }
  });

  const light = new Map<string, string>();
  root.walkDecls(/^--/v, ({ prop, value }) => {
    light.set(prop, value);
  });

  return { light, dark: new Map([...light, ...dark]) };
}

const TEXT = ["--color-text", "--color-text-muted", "--color-text-destructive"];
// Event glyphs and labels appear in rows, so the event colors are checked on both surfaces.
const NON_TEXT = [
  "--color-rule",
  "--color-rule-dotted",
  "--color-focus-ring",
  "--color-marker-glyph",
  "--color-event-obstructive",
  "--color-event-central",
  "--color-event-hypopnea",
  "--color-event-unclassified",
];
const SERIES = Array.from({ length: 10 }, (_, index) => `--color-series-${String(index + 1)}`);
const BOTH_SURFACES = ["--color-page", "--color-row-selected"];

// WCAG AA requires 4.5:1 for text and 3:1 for icons, borders, focus rings, and chart lines.
//
// The list leaves out colors that are faint on purpose. Grid lines only give a chart its structure,
// each marker line ends at a glyph that the list includes, and the lowest heatmap steps are close
// to the page color.
const PAIRS = [
  ...TEXT.flatMap((fg) => BOTH_SURFACES.map((bg) => ({ fg, bg, min: 4.5 }))),
  ...NON_TEXT.flatMap((fg) => BOTH_SURFACES.map((bg) => ({ fg, bg, min: 3 }))),
  // Series lines appear only in charts, and a chart's background is the page color.
  ...SERIES.map((fg) => ({ fg, bg: "--color-page", min: 3 })),
];

describe.each(["light", "dark"] as const)("%s tokens", (scheme) => {
  const tokens = readTokens()[scheme];

  it.each(PAIRS)("$fg on $bg meets $min:1", ({ fg, bg, min }) => {
    const ratio = Color.contrast(
      new Color(tokens.get(fg) ?? fg),
      new Color(tokens.get(bg) ?? bg),
      "WCAG21",
    );

    expect(ratio).toBeGreaterThanOrEqual(min);
  });
});
