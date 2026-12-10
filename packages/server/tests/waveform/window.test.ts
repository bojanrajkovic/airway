import { FileKind } from "@airway/contract/derived/values";
import { readHeader } from "@airway/edf/header";
import { describe, expect, it } from "vitest";
import { piecesOf } from "../../src/waveform/window.ts";
import { syntheticFolder } from "../support/cpap-folder.ts";

describe("piecesOf", () => {
  it("returns missing_signal for a file that lacks one of the viewer's signals", () => {
    const brp = syntheticFolder(1).find(({ path }) => path.endsWith("_BRP.edf"));
    const file = readHeader(brp?.bytes ?? new Uint8Array(), brp?.bytes.length ?? 0)._unsafeUnwrap();
    const withoutPressure = {
      ...file,
      signals: file.signals.filter(({ label }) => label !== "Press.40ms"),
    };
    const window = {
      from: Temporal.Instant.from("2030-01-01T00:00:00Z"),
      to: Temporal.Instant.from("2030-01-01T00:01:00Z"),
      buckets: 100,
    };

    expect(
      piecesOf(
        FileKind.Brp,
        { file: withoutPressure, fromRecord: 0, bytes: new Uint8Array() },
        { window, zone: "UTC" },
      )._unsafeUnwrapErr(),
    ).toEqual({ kind: "missing_signal", label: "Press.40ms" });
  });
});
