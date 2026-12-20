// Reads what the waveform viewer shows. docs/waveforms.md describes it.
import type { Cell } from "@airway/contract/api/query";
import {
  waveformLink,
  type WaveformEvent,
  type WaveformNight,
  type WaveformOverview,
  type WaveformRange,
} from "@airway/contract/api/waveform";
import { EventType, FileKind } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { err, errAsync, ok, okAsync, ResultAsync, type Result } from "neverthrow";
import { isNotFound, readCpapFile, type ReadFailed } from "../ingest/read.ts";
import type { Logger } from "../logger.ts";
import type { QueryRunner, RunError } from "../query/run.ts";
import type { AppContext } from "../runtime/context.ts";
import { inSpanAsync } from "../telemetry.ts";
import {
  ATTR_AIRWAY_WAVEFORM_BYTES_READ,
  ATTR_AIRWAY_WAVEFORM_EVENTS,
  ATTR_AIRWAY_WAVEFORM_FILES,
  ATTR_AIRWAY_WAVEFORM_NIGHT,
  ATTR_AIRWAY_WAVEFORM_POOL,
  ATTR_AIRWAY_WAVEFORM_SESSIONS,
  ATTR_AIRWAY_WAVEFORM_UNCHANGED,
} from "../attributes.ts";

const NIGHT = `select 1 from derived.nights where night = $1::date`;

const SESSIONS = `
select ts, ended_at from derived.sessions
where night = $1::date
order by ts`;

const SEGMENTS = `
select ts, ended_at from derived.segments
where night = $1::date
order by ts`;

const EVENTS = `
select ts, type, duration, outside_mask_on from derived.events
where night = $1::date
order by ts`;

// Lists the night's BRP and PLD files that hold a segment's data, with each file's size and
// SHA-256 at import.
const RECORDING_FILES = `
select path, kind, size, sha256 from derived.files
where night = $1::date
  and kind in ('${FileKind.Brp}', '${FileKind.Pld}')
  and segment is not null
order by path`;

const EVENT_TYPES = valuesOf(EventType);

/** Reports why a night's overview couldn't be read. `not_found` means airway has no data for the night. */
export type NightError = RunError | { kind: "not_found" };

/** Marks a stretch of time between two instants. */
export type TimeRange = { from: Temporal.Instant; to: Temporal.Instant };

/**
 * Reports that no recording overlaps a stretch of a night. `recorded` runs from the start of the
 * night's first recording to the end of its last, and it's null for a night without recordings.
 */
export type Unrecorded = { kind: "unrecorded"; recorded: TimeRange | null };

/**
 * Checks that at least one of a night's recorded `segments` overlaps the stretch from `from` to
 * `to`. A stretch inside a gap between two segments counts as unrecorded.
 */
export function checkRecorded(
  { from, to }: TimeRange,
  segments: readonly TimeRange[],
): Result<null, Unrecorded> {
  const overlaps = segments.some(
    (segment) =>
      Temporal.Instant.compare(segment.from, to) < 0 &&
      Temporal.Instant.compare(segment.to, from) > 0,
  );
  const [first] = segments.toSorted((a, b) => Temporal.Instant.compare(a.from, b.from));
  const last = segments.toSorted((a, b) => Temporal.Instant.compare(a.to, b.to)).at(-1);

  return overlaps
    ? ok(null)
    : err({
        kind: "unrecorded",
        recorded:
          first === undefined || last === undefined ? null : { from: first.from, to: last.to },
      });
}

const toRanges = (rows: readonly Cell[][]): TimeRange[] =>
  rows.flatMap(([from, to]) =>
    from instanceof Temporal.Instant && to instanceof Temporal.Instant ? [{ from, to }] : [],
  );

const toEvents = (rows: readonly Cell[][]): WaveformEvent[] =>
  rows.flatMap(([ts, type, duration, outsideMaskOn]) =>
    ts instanceof Temporal.Instant && typeof type === "string" && isOneOf(EVENT_TYPES, type)
      ? [
          {
            ts,
            type,
            // The `duration` column stores fractional seconds, and `Temporal.Duration.from` accepts
            // only integers.
            duration:
              typeof duration === "number"
                ? Temporal.Duration.from({ milliseconds: Math.round(duration * 1000) })
                : null,
            outsideMaskOn: outsideMaskOn === true,
          },
        ]
      : [],
  );

type RecordingFile = {
  path: string;
  kind: FileKind.Brp | FileKind.Pld;
  size: number;
  sha256: string;
};

const toRecordingFiles = (rows: readonly Cell[][]): RecordingFile[] =>
  rows.flatMap(([path, kind, size, sha256]) =>
    typeof path === "string" &&
    (kind === FileKind.Brp || kind === FileKind.Pld) &&
    typeof size === "number" &&
    typeof sha256 === "string"
      ? [{ path, kind, size, sha256 }]
      : [],
  );

/**
 * Hashes the files' paths and SHA-256 values into the version of a night's recording files. The
 * version changes when ingest imports a file whose bytes changed, and when ingest adds or removes
 * one of the night's files.
 */
export function recordingsVersion(
  files: readonly Pick<RecordingFile, "path" | "sha256">[],
): string {
  const hash = createHash("sha256");

  for (const { path, sha256 } of files) {
    hash.update(`${path}\0${sha256}\n`);
  }

  return hash.digest("hex");
}

/** Holds one recording file's bytes. `name` is the file's name without its folder. */
export type Recording = {
  kind: FileKind.Brp | FileKind.Pld;
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
};

/**
 * Holds a night's recording files and their version. When the caller already has that version,
 * `kind` is `unchanged` and `files` is absent.
 */
export type NightRecordings =
  | { kind: "unchanged"; version: string }
  | { kind: "changed"; version: string; files: Recording[] };

/** Reports that a file is gone, or that its size differs from its size at import. */
export type FileChanged = { kind: "file_changed"; path: string };

/** Reports why a night's recording files couldn't be read. */
export type RecordingsError = NightError | FileChanged | { kind: "unreadable"; cause: ReadFailed };

/** Holds the URL that opens the waveform viewer at a stretch of one night. */
export type WaveformLink = { link: string };

export class WaveformService {
  private readonly ctx: Pick<AppContext, "config">;
  private readonly logger: Logger;

  constructor(
    private readonly runner: QueryRunner,
    ctx: Pick<AppContext, "config" | "logger">,
  ) {
    this.ctx = ctx;
    this.logger = ctx.logger.child({ module: "waveform" });
  }

  /**
   * Returns the whole of each BRP and PLD file that holds a segment's data for one night, in path
   * order. Returns `unchanged` before it reads any file when `known` is the files' current version.
   *
   * Returns `file_changed` when a file is gone or its size differs from its size at import.
   */
  recordings(
    { night }: WaveformNight,
    known: string | null,
    signal: AbortSignal,
  ): ResultAsync<NightRecordings, RecordingsError> {
    return inSpanAsync("waveform.recordings", (span) => {
      const values = [night.toString()];

      span.setAttributes({
        [ATTR_AIRWAY_WAVEFORM_POOL]: this.runner.pool,
        [ATTR_AIRWAY_WAVEFORM_NIGHT]: night.toString(),
      });

      const read = ({ path, kind, size }: RecordingFile): ResultAsync<Recording, RecordingsError> =>
        readCpapFile(this.ctx, path)
          .mapErr((error): RecordingsError => {
            if (isNotFound(error.cause)) {
              return { kind: "file_changed", path };
            }

            this.logger.error({ error, night: night.toString() }, "recording file is unreadable");

            return { kind: "unreadable", cause: error };
          })
          .andThen((bytes) =>
            bytes.byteLength === size
              ? ok({ kind, name: basename(path), bytes })
              : err<never, RecordingsError>({ kind: "file_changed", path }),
          );

      return this.runner
        .run(
          [
            { text: NIGHT, values },
            { text: RECORDING_FILES, values },
          ],
          signal,
        )
        .andThen(([nights, listed]): ResultAsync<NightRecordings, RecordingsError> => {
          if (nights.rows.length === 0) {
            return errAsync({ kind: "not_found" });
          }

          const files = toRecordingFiles(listed.rows);
          const version = recordingsVersion(files);

          span.setAttributes({
            [ATTR_AIRWAY_WAVEFORM_FILES]: files.length,
            [ATTR_AIRWAY_WAVEFORM_UNCHANGED]: version === known,
          });

          if (version === known) {
            return okAsync({ kind: "unchanged", version });
          }

          return ResultAsync.combine(files.map(read)).map((recordings) => {
            span.setAttribute(
              ATTR_AIRWAY_WAVEFORM_BYTES_READ,
              recordings.reduce((total, { bytes }) => total + bytes.byteLength, 0),
            );

            return { kind: "changed", version, files: recordings };
          });
        });
    });
  }

  /**
   * Returns a link that opens the waveform viewer at a stretch of one night. Returns `unrecorded`
   * when none of the night's recordings overlaps the stretch, because the viewer would draw an empty plot.
   */
  open(
    range: WaveformRange,
    signal: AbortSignal,
  ): ResultAsync<WaveformLink, NightError | Unrecorded> {
    return this.night(range, signal).andThen(({ segments }) =>
      checkRecorded(range, segments).map(() => ({
        link: new URL(waveformLink(range), this.ctx.config.publicUrl).href,
      })),
    );
  }

  /**
   * Returns a night's sessions, the time ranges that its BRP files cover, and its events, each in
   * time order. The statements run in one transaction, so they all read the same snapshot even if
   * an import finishes during the call.
   */
  night({ night }: WaveformNight, signal: AbortSignal): ResultAsync<WaveformOverview, NightError> {
    return inSpanAsync("waveform.night", (span) => {
      const values = [night.toString()];

      span.setAttributes({
        [ATTR_AIRWAY_WAVEFORM_POOL]: this.runner.pool,
        [ATTR_AIRWAY_WAVEFORM_NIGHT]: night.toString(),
      });

      return this.runner
        .run(
          [
            { text: NIGHT, values },
            { text: SESSIONS, values },
            { text: SEGMENTS, values },
            { text: EVENTS, values },
          ],
          signal,
        )
        .andThen(([nights, sessions, segments, events]) => {
          if (nights.rows.length === 0) {
            return err({ kind: "not_found" as const });
          }

          const overview: WaveformOverview = {
            night,
            sessions: toRanges(sessions.rows),
            segments: toRanges(segments.rows),
            events: toEvents(events.rows),
          };

          span.setAttributes({
            [ATTR_AIRWAY_WAVEFORM_SESSIONS]: overview.sessions.length,
            [ATTR_AIRWAY_WAVEFORM_EVENTS]: overview.events.length,
          });

          return ok(overview);
        });
    });
  }
}
