import { beforeEach, vi } from "vitest";

// The web app formats text for `navigator.language`, which Node reads from the machine's `LANG`.
// This hook sets `navigator.language` to US English before each unit test, and a test for another
// locale mocks `navigator.language` itself.
beforeEach(() => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
});
