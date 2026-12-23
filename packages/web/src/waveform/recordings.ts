// Loads a night's recording files from `/recordings`. docs/waveforms.md describes the route.
import { FileKind } from "@airway/contract/derived/values";
import { isOneOf } from "@airway/contract/enum";
import { EdfFormatError, readHeader, type EdfFileHeaders } from "@airway/edf/header";
import { queryOptions } from "@tanstack/react-query";
import { HttpError } from "../api/errors.ts";
import { buildSignalRuns, type SignalRun } from "./window.ts";

/** Names the two kinds of file that hold the viewer's signals. */
export type WaveformFileKind = FileKind.Brp | FileKind.Pld;

const KINDS: readonly WaveformFileKind[] = [FileKind.Brp, FileKind.Pld];

/**
 * Holds one recording file's kind, header, and record bytes. `records` starts at the first byte of
 * the first record, so `createSignalView` can decode it.
 */
export type NightRecording = { kind: WaveformFileKind; file: EdfFileHeaders; records: Uint8Array };

/**
 * Parses the header of one recording file and returns it with the bytes of the file's records.
 * Throws an `EdfFormatError` when the header doesn't parse or the file ends inside a record.
 */
export function readRecording(kind: WaveformFileKind, bytes: Uint8Array): NightRecording {
  const file = readHeader(bytes);

  if (file.size.verdict === "reject") {
    throw new EdfFormatError({ kind: "size_rejected", reason: file.size.reason });
  }

  return { kind, file, records: bytes.subarray(file.header.headerBytes) };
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
  const files = await Promise.all(
    [...form.entries()].flatMap(([kind, part]) =>
      isOneOf(KINDS, kind) && part instanceof File
        ? [part.arrayBuffer().then((buffer) => ({ kind, name: part.name, buffer }))]
        : [],
    ),
  );

  return files.flatMap(({ kind, name, buffer }) => {
    try {
      return buildSignalRuns(readRecording(kind, new Uint8Array(buffer)), zone);
    } catch (error) {
      throw error instanceof EdfFormatError
        ? new Error(`airway can't read ${name}: ${error.kind}`, { cause: error })
        : error;
    }
  });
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
export function buildRecordingsQuery(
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
