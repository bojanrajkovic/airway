// Reads what the waveform viewer shows. docs/waveforms.md describes it.
import type { Cell } from "@airway/contract/api/query";
import {
  buildWaveformLink,
  type WaveformEvent,
  type WaveformNight,
  type WaveformOverview,
  type WaveformRange,
} from "@airway/contract/api/waveform";
import { Adjustment, EventType, FileKind } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import {
  ATTR_AIRWAY_WAVEFORM_BYTES_READ,
  ATTR_AIRWAY_WAVEFORM_DISCONNECTIONS,
  ATTR_AIRWAY_WAVEFORM_EVENTS,
  ATTR_AIRWAY_WAVEFORM_FILES,
  ATTR_AIRWAY_WAVEFORM_NIGHT,
  ATTR_AIRWAY_WAVEFORM_SESSIONS,
  ATTR_AIRWAY_WAVEFORM_UNCHANGED,
} from "../attributes.ts";
import type { Config } from "../config.ts";
import { isNotFound, ReadFailed, type CpapFolder } from "../cpap-folder.ts";
import type { QueryRunner, Ran, RunRefused } from "../db/run.ts";
import type { Logger } from "../logger.ts";
import { settleAll } from "../promises.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";

const NIGHT = `select 1 from derived.nights where night = $1::date and has_details`;

const SESSIONS = `
select ts, ended_at from derived.sessions
where night = $1::date
order by ts`;

const SEGMENTS = `
select ts, ended_at from derived.segments
where night = $1::date
order by ts`;

const DISCONNECTIONS = `
select ts, ended_at from derived.disconnections
where night = $1::date
order by ts`;

const EVENTS = `
select ts, type, duration, outside_mask_on, excluded_by from derived.events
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
const ADJUSTMENTS = valuesOf(Adjustment);

/** Reports why a night's overview couldn't be read. `not_found` means airway has no detail files for the night. */
export type NightError = RunRefused | { kind: "not_found" };

/** Marks a stretch of time between two instants. */
type TimeRange = { from: Temporal.Instant; to: Temporal.Instant };

/**
 * Reports that no recording overlaps a stretch of a night. `recorded` runs from the start of the
 * night's first recording to the end of its last, and it's null for a night without recordings.
 */
export type Unrecorded = { kind: "unrecorded"; recorded: TimeRange | null };

/** Reports that at least one recording overlaps a stretch of a night. */
type Recorded = { kind: "recorded" };

/**
 * Checks that at least one of a night's recorded `segments` overlaps the stretch from `from` to
 * `to`. Returns `Unrecorded` for a stretch inside a gap between two segments.
 */
export function checkRecorded(
  { from, to }: TimeRange,
  segments: readonly TimeRange[],
): Recorded | Unrecorded {
  const overlaps = segments.some(
    (segment) =>
      Temporal.Instant.compare(segment.from, to) < 0 &&
      Temporal.Instant.compare(segment.to, from) > 0,
  );
  const [first] = segments.toSorted((a, b) => Temporal.Instant.compare(a.from, b.from));
  const last = segments.toSorted((a, b) => Temporal.Instant.compare(a.to, b.to)).at(-1);

  return overlaps
    ? { kind: "recorded" }
    : {
        kind: "unrecorded",
        recorded:
          first === undefined || last === undefined ? null : { from: first.from, to: last.to },
      };
}

const toRanges = (rows: readonly Cell[][]): TimeRange[] =>
  rows.flatMap(([from, to]) =>
    from instanceof Temporal.Instant && to instanceof Temporal.Instant ? [{ from, to }] : [],
  );

const toEvents = (rows: readonly Cell[][]): WaveformEvent[] =>
  rows.flatMap(([ts, type, duration, outsideMaskOn, excludedBy]) =>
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
            excludedBy:
              typeof excludedBy === "string" && isOneOf(ADJUSTMENTS, excludedBy)
                ? excludedBy
                : null,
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
export function computeRecordingsVersion(
  files: readonly Pick<RecordingFile, "path" | "sha256">[],
): string {
  const hash = createHash("sha256");

  for (const { path, sha256 } of files) {
    hash.update(`${path}\0${sha256}\n`);
  }

  return hash.digest("hex");
}

/** Holds one recording file's bytes. `name` is the file's name without its folder. */
type Recording = {
  kind: FileKind.Brp | FileKind.Pld;
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
};

/**
 * Holds a night's recording files and their version. When the caller already has that version,
 * `kind` is `unchanged` and `files` is absent.
 */
type NightRecordings =
  | { kind: "unchanged"; version: string }
  | { kind: "changed"; version: string; files: Recording[] };

/** Reports that a file is gone, or that its size differs from its size at import. */
export type FileChanged = { kind: "file_changed"; path: string };

/** Reports why `readRecordings` failed. */
export type RecordingsError = NightError | FileChanged;

/** Holds the URL that opens the waveform viewer at a stretch of one night. */
type WaveformOpened = { kind: "opened"; link: string };

export class WaveformService {
  private readonly log: Logger;

  constructor(
    private readonly runner: QueryRunner,
    private readonly folder: CpapFolder,
    private readonly config: Pick<Config, "publicUrl">,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "WaveformService" });
  }

  /** Reads one file. Returns `file_changed` when the file is gone or its size differs from `size`. */
  private async read({ path, kind, size }: RecordingFile): Promise<Recording | FileChanged> {
    try {
      const bytes = await this.folder.read(path);

      return bytes.byteLength === size
        ? { kind, name: basename(path), bytes }
        : { kind: "file_changed", path };
    } catch (error) {
      if (error instanceof ReadFailed && isNotFound(error.cause)) {
        return { kind: "file_changed", path };
      }

      throw error;
    }
  }

  /**
   * Returns the whole of each BRP and PLD file that holds a segment's data for one night, in path
   * order. Returns `unchanged` before it reads any file when `known` is the files' current version.
   *
   * When a file is gone or its size differs from its size at import, `readRecordings` logs the path
   * of the first such file and returns `file_changed`. Throws `ReadFailed` when a file exists but
   * can't be read.
   */
  @Traced()
  async readRecordings(
    { night }: WaveformNight,
    known: string | null,
    signal: AbortSignal,
  ): Promise<NightRecordings | RecordingsError> {
    const span = getCurrentSpan();
    const values = [night.toString()];

    span.setAttribute(ATTR_AIRWAY_WAVEFORM_NIGHT, night.toString());

    const outcome = await this.runner.run(
      [
        { text: NIGHT, values },
        { text: RECORDING_FILES, values },
      ],
      signal,
    );
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [nights, listed] = outcome.results;
    if (nights.rows.length === 0) {
      return { kind: "not_found" };
    }

    const files = toRecordingFiles(listed.rows);
    const version = computeRecordingsVersion(files);

    span.setAttributes({
      [ATTR_AIRWAY_WAVEFORM_FILES]: files.length,
      [ATTR_AIRWAY_WAVEFORM_UNCHANGED]: version === known,
    });

    if (version === known) {
      return { kind: "unchanged", version };
    }

    const recordings: Recording[] = [];
    for (const read of await settleAll(files.map(async (file) => await this.read(file)))) {
      if (read.kind === "file_changed") {
        this.log.warn(
          { night: night.toString(), path: read.path },
          "recording file is gone, or its size changed since its import",
        );

        return read;
      }

      recordings.push(read);
    }

    span.setAttribute(
      ATTR_AIRWAY_WAVEFORM_BYTES_READ,
      recordings.reduce((total, { bytes }) => total + bytes.byteLength, 0),
    );

    return { kind: "changed", version, files: recordings };
  }

  /**
   * Returns a link that opens the waveform viewer at a stretch of one night. Returns `unrecorded`
   * when none of the night's recordings overlaps the stretch, because the viewer would draw an empty plot.
   */
  async open(
    range: WaveformRange,
    signal: AbortSignal,
  ): Promise<WaveformOpened | NightError | Unrecorded> {
    const outcome = await this.getNight(range, signal);
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const checked = checkRecorded(range, outcome.result.segments);

    return checked.kind === "recorded"
      ? { kind: "opened", link: new URL(buildWaveformLink(range), this.config.publicUrl).href }
      : checked;
  }

  /**
   * Returns a night's sessions, the time ranges that its BRP files cover, its disconnections, and
   * its events, each in time order. The statements run in one transaction, so they all read the same snapshot even if
   * an import finishes during the call.
   */
  @Traced()
  async getNight(
    { night }: WaveformNight,
    signal: AbortSignal,
  ): Promise<Ran<WaveformOverview> | NightError> {
    const span = getCurrentSpan();
    const values = [night.toString()];

    span.setAttribute(ATTR_AIRWAY_WAVEFORM_NIGHT, night.toString());

    const outcome = await this.runner.run(
      [
        { text: NIGHT, values },
        { text: SESSIONS, values },
        { text: SEGMENTS, values },
        { text: DISCONNECTIONS, values },
        { text: EVENTS, values },
      ],
      signal,
    );
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [nights, sessions, segments, disconnections, events] = outcome.results;
    if (nights.rows.length === 0) {
      return { kind: "not_found" };
    }

    const overview: WaveformOverview = {
      night,
      sessions: toRanges(sessions.rows),
      segments: toRanges(segments.rows),
      disconnections: toRanges(disconnections.rows),
      events: toEvents(events.rows),
    };

    span.setAttributes({
      [ATTR_AIRWAY_WAVEFORM_SESSIONS]: overview.sessions.length,
      [ATTR_AIRWAY_WAVEFORM_DISCONNECTIONS]: overview.disconnections.length,
      [ATTR_AIRWAY_WAVEFORM_EVENTS]: overview.events.length,
    });

    return { kind: "ran", result: overview };
  }
}
