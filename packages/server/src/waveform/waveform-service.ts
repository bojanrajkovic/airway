// Reads what the waveform viewer shows. docs/waveforms.md describes it.
import type { Cell } from "@airway/contract/api/query";
import type {
  WaveformData,
  WaveformEvent,
  WaveformNight,
  WaveformOverview,
  WaveformWindow,
} from "@airway/contract/api/waveform";
import { EventType, FileKind } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { err, ok, ResultAsync } from "neverthrow";
import { readEdfRecords, type EdfFileError, type FileChanged } from "../ingest/edf.ts";
import type { Logger } from "../logger.ts";
import type { QueryRunner, RunError } from "../query/run.ts";
import type { AppContext } from "../runtime/context.ts";
import { inSpanAsync } from "../telemetry.ts";
import { emptySeries, labelsOf, piecesOf, recordsFor, type SignalPiece } from "./window.ts";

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

// Lists the BRP and PLD files of the segments that overlap the window, with each file's size at
// import.
const WINDOW_FILES = `
select files.path, files.kind, files.size
from derived.files
join derived.segments using (night, segment)
where files.night = $1::date
  and files.kind in ('${FileKind.Brp}', '${FileKind.Pld}')
  and segments.ts < $3::timestamptz and segments.ended_at > $2::timestamptz
order by files.path`;

// An event's ts is its start, or its end when it has no duration.
const WINDOW_EVENTS = `
select ts, type, duration, outside_mask_on from derived.events
where night = $1::date
  and ts < $3::timestamptz
  and ts + make_interval(secs => coalesce(duration, 0)) >= $2::timestamptz
order by ts`;

const EVENT_TYPES = valuesOf(EventType);

/**
 * Reports why a waveform read failed. `not_found` means airway has no data for the night.
 * `unreadable` means airway can't read or parse a recording file that ingest imported.
 */
export type WaveformError =
  | RunError
  | { kind: "not_found" }
  | FileChanged
  | { kind: "unreadable"; cause: EdfFileError };

type WindowFile = { path: string; kind: FileKind.Brp | FileKind.Pld; size: number };

const toFiles = (rows: readonly Cell[][]): WindowFile[] =>
  rows.flatMap(([path, kind, size]) =>
    typeof path === "string" &&
    (kind === FileKind.Brp || kind === FileKind.Pld) &&
    typeof size === "number"
      ? [{ path, kind, size }]
      : [],
  );

type TimeRange = { from: Temporal.Instant; to: Temporal.Instant };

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
            duration: typeof duration === "number" ? duration : null,
            outsideMaskOn: outsideMaskOn === true,
          },
        ]
      : [],
  );

type FileRead = { bytesRead: number; pieces: SignalPiece[] };

export class WaveformService {
  readonly #runner: QueryRunner;
  readonly #ctx: Pick<AppContext, "config">;
  readonly #logger: Logger;

  constructor(runner: QueryRunner, ctx: Pick<AppContext, "config" | "logger">) {
    this.#runner = runner;
    this.#ctx = ctx;
    this.#logger = ctx.logger.child({ module: "waveform" });
  }

  /**
   * Returns each signal's values over a window of one night, and the events that overlap the
   * window. It reads only the records that cover the window, from the files of the segments that
   * overlap it. A window that overlaps no segment returns empty lists of pieces.
   *
   * Returns `file_changed` when a file is gone or its size differs from its size at import.
   */
  window(
    { night, from, to, buckets }: WaveformWindow,
    signal: AbortSignal,
  ): ResultAsync<WaveformData, WaveformError> {
    return inSpanAsync("waveform.window", (span) => {
      const values = [night.toString(), from.toString(), to.toString()];
      const window = { from, to, buckets };
      const zone = this.#ctx.config.timeZone;

      span.setAttributes({
        "airway.waveform.pool": this.#runner.pool,
        "airway.waveform.night": night.toString(),
        "airway.waveform.buckets": buckets,
      });

      const read = ({ path, kind, size }: WindowFile): ResultAsync<FileRead, WaveformError> =>
        readEdfRecords(this.#ctx, path, {
          size,
          labels: labelsOf(kind),
          range: recordsFor(kind, window, zone),
        })
          .map((records) => ({
            bytesRead: records.bytesRead,
            pieces: piecesOf(kind, records, { window, zone }),
          }))
          .mapErr((error): WaveformError => {
            if (error.kind === "file_changed") {
              return error;
            }

            this.#logger.error({ error, night: night.toString() }, "waveform file is unreadable");

            return { kind: "unreadable", cause: error };
          });

      return this.#runner
        .run(
          [
            { text: NIGHT, values: [night.toString()] },
            { text: WINDOW_FILES, values },
            { text: WINDOW_EVENTS, values },
          ],
          signal,
        )
        .andThen(([nights, files, events]) =>
          nights.rows.length === 0
            ? err<never, WaveformError>({ kind: "not_found" })
            : ResultAsync.combine(toFiles(files.rows).map(read)).map((reads) => {
                const signals = emptySeries();

                for (const { signal: name, piece } of reads.flatMap(({ pieces }) => pieces)) {
                  signals[name].pieces.push(piece);
                }

                for (const series of Object.values(signals)) {
                  series.pieces.sort((a, b) => Temporal.Instant.compare(a.start, b.start));
                }

                span.setAttributes({
                  "airway.waveform.files": reads.length,
                  "airway.waveform.bytes_read": reads.reduce(
                    (total, { bytesRead }) => total + bytesRead,
                    0,
                  ),
                });

                return { signals, events: toEvents(events.rows) };
              }),
        );
    });
  }

  /**
   * Returns a night's sessions, the time ranges that its BRP files cover, and its events, each in
   * time order. The statements run in one transaction, so they all read the same snapshot even if
   * an import finishes during the call.
   */
  night(
    { night }: WaveformNight,
    signal: AbortSignal,
  ): ResultAsync<WaveformOverview, WaveformError> {
    return inSpanAsync("waveform.night", (span) => {
      const values = [night.toString()];

      span.setAttributes({
        "airway.waveform.pool": this.#runner.pool,
        "airway.waveform.night": night.toString(),
      });

      return this.#runner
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
            "airway.waveform.sessions": overview.sessions.length,
            "airway.waveform.events": overview.events.length,
          });

          return ok(overview);
        });
    });
  }
}
