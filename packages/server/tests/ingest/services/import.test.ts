import { describe, expect, it } from "vitest";
import { getLastChanged } from "../../../src/ingest/services/import.ts";

const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);

describe("getLastChanged", () => {
  it.each([
    {
      name: "a copy preserved an older mtime",
      mtime: "2026-01-01T00:00:00Z",
      expected: "2026-01-01T00:00:00Z",
    },
    {
      name: "mtime is later than ctime",
      mtime: "2026-06-01T05:00:00Z",
      expected: "2026-06-01T00:00:00Z",
    },
    { name: "mtime equals ctime", mtime: "2026-06-01T00:00:00Z", expected: "2026-06-01T00:00:00Z" },
  ])("returns the earlier of mtime and ctime when $name", ({ mtime, expected }) => {
    expect(getLastChanged({ ctime: at("2026-06-01T00:00:00Z"), mtime: at(mtime) })).toEqual(
      at(expected),
    );
  });
});
