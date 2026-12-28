import { beforeAll } from "vitest";

// A chart redraws when a font finishes loading. Before a file's tests run, this hook loads every
// font that the page's CSS declares, so no font finishes loading during a test.
beforeAll(async () => {
  await Promise.all(Array.from(document.fonts, async (face) => await face.load()));
});
