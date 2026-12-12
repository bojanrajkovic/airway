import { FileKind } from "@airway/contract/derived/values";
import { describe, expect, it, vi } from "vitest";
import { HttpError, httpStatus } from "../../src/api/errors.ts";
import { loadRecordings, readRecording } from "../../src/waveform/recordings.ts";
import type { SignalRun } from "../../src/waveform/window.ts";
import { RECORDING_FILES, recordingsForm, RUNS, ZONE } from "../support/recordings.ts";

const NIGHT = Temporal.PlainDate.from("2030-01-07");
const BRP = RECORDING_FILES.find(({ kind }) => kind === FileKind.Brp)?.bytes ?? new Uint8Array();
const NAME = "20300107_221500_BRP.edf";
const { signal } = new AbortController();

describe("readRecording", () => {
  it("returns the file's header and the bytes of its records", () => {
    const { kind, file, records } = readRecording(FileKind.Brp, NAME, BRP)._unsafeUnwrap();

    expect(kind).toBe(FileKind.Brp);
    expect(file.signals.map(({ label }) => label)).toEqual(
      expect.arrayContaining(["Flow.40ms", "Press.40ms"]),
    );
    expect(records).toEqual(BRP.subarray(file.header.headerBytes));
    expect(records.length).toBeGreaterThan(0);
  });

  it.each([
    ["ends inside its header", BRP.subarray(0, 100), { kind: "header_too_short" }],
    [
      "ends inside a record",
      BRP.subarray(0, BRP.length - 3),
      { kind: "size_rejected", reason: "truncated" },
    ],
  ])("returns unreadable for a file that %s", (_case, bytes, cause) => {
    expect(readRecording(FileKind.Brp, NAME, bytes)._unsafeUnwrapErr()).toMatchObject({
      kind: "unreadable",
      name: NAME,
      cause,
    });
  });
});

describe("loadRecordings", () => {
  it("requests the night and returns each file's signal runs, in the response's order", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => await Promise.resolve(new Response(recordingsForm(RECORDING_FILES))),
    );
    const summary = (runs: readonly SignalRun[]): unknown[] =>
      runs.map(({ signal: name, stored, run }) => [name, stored, run.start, run.samples.length]);

    const runs = await loadRecordings(fetch, NIGHT, ZONE, signal);

    expect(fetch).toHaveBeenCalledExactlyOnceWith("/recordings/2030-01-07", {
      headers: { accept: "application/json" },
      signal,
    });
    // Each BRP file and each PLD file holds two of the viewer's signals.
    expect(runs).toHaveLength(RECORDING_FILES.length * 2);
    expect(summary(runs)).toEqual(summary(RUNS));
  });

  it("throws an error with the response's status for a failed response", async () => {
    const fetch: typeof globalThis.fetch = async () =>
      await Promise.resolve(Response.json({ error: "file_changed" }, { status: 412 }));

    const error: unknown = await loadRecordings(fetch, NIGHT, ZONE, signal).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(HttpError);
    expect(httpStatus(error)).toBe(412);
  });

  it("throws an error whose message includes the name of a file that it can't read", async () => {
    const [first] = RECORDING_FILES;
    const cut = first === undefined ? [] : [{ ...first, bytes: first.bytes.subarray(0, 100) }];
    const fetch: typeof globalThis.fetch = async () =>
      await Promise.resolve(new Response(recordingsForm(cut)));

    await expect(loadRecordings(fetch, NIGHT, ZONE, signal)).rejects.toThrow(
      `airway can't read ${first?.path.split("/").at(-1) ?? ""}: header_too_short`,
    );
  });
});
