// Loads a night's recording files from `/recordings`. docs/waveforms.md describes the route.
import { FileKind } from "@airway/contract/derived/values";
import { isOneOf } from "@airway/contract/enum";
import { readHeader, type EdfFileHeaders, type EdfFormatReason } from "@airway/edf/header";
import { queryOptions } from "@tanstack/react-query";
import { err, ok, Result } from "neverthrow";
import { HttpError } from "../api/errors.ts";
import { formatReason, signalRuns, type SignalRun } from "./window.ts";

/** Names the two kinds of file that hold the viewer's signals. */
export type WaveformFileKind = FileKind.Brp | FileKind.Pld;

const KINDS: readonly WaveformFileKind[] = [FileKind.Brp, FileKind.Pld];

/**
 * Holds one recording file's kind, header, and record bytes. `records` starts at the first byte of
 * the first record, so `signalView` can decode it.
 */
export type NightRecording = { kind: WaveformFileKind; file: EdfFileHeaders; records: Uint8Array };

/** Reports that the file called `name` has a header that can't be parsed, or ends inside a record. */
export type UnreadableRecording = { kind: "unreadable"; name: string; cause: EdfFormatReason };

/** Parses the header of one recording file and returns it with the bytes of the file's records. */
export function readRecording(
  kind: WaveformFileKind,
  name: string,
  bytes: Uint8Array,
): Result<NightRecording, UnreadableRecording> {
  return Result.fromThrowable(() => readHeader(bytes), formatReason)()
    .andThen((file) =>
      file.size.verdict === "reject"
        ? err<never, EdfFormatReason>({ kind: "size_rejected", reason: file.size.reason })
        : ok({ kind, file, records: bytes.subarray(file.header.headerBytes) }),
    )
    .mapErr((cause) => ({ kind: "unreadable", name, cause }));
}

/**
 * Requests a night's recording files through `fetch` and returns a run for each signal of each
 * file, in the response's order. `zone` is the zone of the device's clock. Throws an `HttpError`
 * for a failed response. Throws an `Error` for a file that it can't read, or that lacks one of the
 * viewer's signals. The message includes the file's name.
 */
export async function loadRecordings(
  fetch: typeof globalThis.fetch,
  night: Temporal.PlainDate,
  zone: string,
  signal: AbortSignal,
): Promise<SignalRun[]> {
  const response = await fetch(`/recordings/${night.toString()}`, {
    // The proxy responds with 401 to a request that accepts only JSON, and `signInFetch` then signs
    // the person in again. tRPC requests send the same header.
    headers: { accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    throw new HttpError(
      response.status,
      `The night's recordings failed to load, with status ${response.status.toString()}.`,
    );
  }

  const form = await response.formData();
  const read = await Promise.all(
    [...form.entries()].flatMap(([kind, part]) =>
      isOneOf(KINDS, kind) && part instanceof File
        ? [
            part.arrayBuffer().then((buffer) =>
              readRecording(kind, part.name, new Uint8Array(buffer)).andThen((recording) =>
                signalRuns(recording, zone).mapErr((cause): UnreadableRecording => ({
                  kind: "unreadable",
                  name: part.name,
                  cause,
                })),
              ),
            ),
          ]
        : [],
    ),
  );

  return Result.combine(read).match(
    (runs) => runs.flat(),
    ({ name, cause }) => {
      throw new Error(`airway can't read ${name}: ${cause.kind}`);
    },
  );
}

/**
 * Returns the query options that load a night's recording files. The route's loader and the page
 * both call it, so they share one cache entry. `zone` is the home time zone, which is the zone of
 * the device's clock.
 *
 * `staleTime` is `Infinity`, so the page loads the files once while it's open. The route's loader
 * loads them again each time the viewer opens. The browser then sends the stored response's
 * `ETag`, and the server responds with 304 unless an import changed the files.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- TanStack Query infers the options type
export function recordingsQuery(
  fetch: typeof globalThis.fetch,
  night: Temporal.PlainDate,
  zone: string,
) {
  return queryOptions({
    queryKey: ["recordings", night.toString()],
    queryFn: async ({ signal }) => await loadRecordings(fetch, night, zone, signal),
    staleTime: Infinity,
  });
}
