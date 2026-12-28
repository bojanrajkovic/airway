import { beforeAll } from "vitest";

// A chart draws again when a font finishes loading. This hook loads every font that the page's
// CSS declares before a file's tests run, so no font finishes loading during a test.
beforeAll(async () => {
  await Promise.all(Array.from(document.fonts, async (face) => await face.load()));
});
