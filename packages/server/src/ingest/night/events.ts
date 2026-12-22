import type { Span as OtelSpan } from "@opentelemetry/api";
import { errAsync, ResultAsync } from "neverthrow";
import { toInstant } from "@airway/contract/clock";
import {
  AhiOutcome,
  EVENT_LABELS,
  EventSource,
  EventType,
  type FileKind,
} from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import { ruleSetFor } from "@airway/contract/profile";
import { nightRow, type ScoredNight } from "@airway/derived/nights";
import type { EventRow } from "@airway/derived/rows";
import { assignEvents, type Session, type Sessions } from "@airway/derived/sessions";
import type { UsedStrDay } from "@airway/derived/str";
import { AIRSENSE } from "@airway/edf/airsense";
import type { EdfAnnotation } from "@airway/edf/annotations";
import type { EdfFileHeaders } from "@airway/edf/header";
import {
  ATTR_AIRWAY_AHI_CHECK,
  ATTR_AIRWAY_AHI_COMPUTED_TENTHS,
  ATTR_AIRWAY_AHI_MACHINE_TENTHS,
  ATTR_AIRWAY_EVENTS,
  ATTR_AIRWAY_EVENT_COUNT,
  ATTR_AIRWAY_EVENT_FILES,
  ATTR_AIRWAY_EVENT_LABEL,
  ATTR_AIRWAY_FILE_PATH,
  ATTR_AIRWAY_NIGHT,
  ATTR_ERROR_TYPE,
} from "../../attributes.ts";
import type { Logger } from "../../logger.ts";
import type { Config } from "../../config.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import {
  fileError,
  type CheckedFile,
  type EdfFileError,
  type EdfFiles,
  type FileCheck,
} from "../files/edf.ts";
import type { ReadyFile } from "../files/versions.ts";

/**
 * Describes an EVE file that passed the readiness check. `edf` is the header that the check
 * read.
 */
export type EveFile = ReadyFile & { kind: FileKind.Eve; edf: EdfFileHeaders };

/** Describes one night's input to `EventScorer.score`. `Segmenter.build` produces `sessions`. */
export type NightEvents = {
  night: Temporal.PlainDate;
  /** `toInstant` reads each EVE header's device-clock start in this home time zone. */
  zone: string;
  day: UsedStrDay;
  files: readonly EveFile[];
  sessions: Pick<Sessions, "sessions" | "approximate">;
};

/** Adds the night's event rows and each EVE file's checksum checks to the result of `nightRow`. */
export type ScoredEvents = ScoredNight & { events: EventRow[]; checks: FileCheck[] };

/**
 * Describes the annotations that `readEve` read from one EVE file. Each onset is the number of
 * seconds after `start`, which is the file's start time.
 */
export type FileAnnotations = {
  path: string;
  start: Temporal.Instant;
  annotations: readonly EdfAnnotation[];
};

/**
 * Records how many times an EVE label that airway doesn't recognize appears in one EVE file.
 */
export type UnknownLabel = { label: string; path: string; count: number };

export type PlacedEvents = { events: EventRow[]; unknownLabels: UnknownLabel[] };

/** Maps each EVE label, in lowercase, to its event type. */
const EVENT_TYPE_OF: ReadonlyMap<string, EventType> = new Map(
  valuesOf(EventType).flatMap((type) =>
    type === EventType.Other ? [] : [[EVENT_LABELS[type].toLowerCase(), type] as const],
  ),
);

const RECORDING_STARTS = "recording starts";

/**
 * Converts a night's EVE annotations into event rows sorted by time, and uses `assignEvents` to
 * place each row in a session. Label matching ignores case. `toEvents` drops "Recording starts",
 * turns any label that it doesn't recognize into an `other` event, and keeps the original text in
 * the event's `label`. `unknownLabels` lists each of those labels once per file, with the number
 * of times it appears in that file. An onset marks the end of an event, so a row's `ts` is the
 * annotation's onset minus its duration. The machine writes a duration of 0 for the events that
 * it doesn't time, such as hypopneas and arousals, and `toEvents` stores that 0 as null.
 */
export function toEvents(
  night: Temporal.PlainDate,
  files: readonly FileAnnotations[],
  sessions: readonly Session[],
): PlacedEvents {
  const unknown = new Map<string, UnknownLabel>();
  const read = files
    .flatMap(({ path, start, annotations }) =>
      annotations.flatMap(({ onset, duration, label }) => {
        if (label.toLowerCase() === RECORDING_STARTS) {
          return [];
        }

        const type = EVENT_TYPE_OF.get(label.toLowerCase()) ?? EventType.Other;

        if (type === EventType.Other) {
          const key = JSON.stringify([path, label]);
          const seen = unknown.get(key);

          unknown.set(key, { label, path, count: (seen?.count ?? 0) + 1 });
        }

        const ts = start.add({ milliseconds: Math.round((onset - duration) * 1000) });

        return [{ ts, duration: duration === 0 ? null : duration, type, label }];
      }),
    )
    .toSorted((a, b) => Temporal.Instant.compare(a.ts, b.ts));
  const places = assignEvents(
    read.map(({ ts, duration }) => ({
      start: ts,
      end: ts.add({ milliseconds: Math.round((duration ?? 0) * 1000) }),
    })),
    sessions,
  );

  return {
    events: read.map((event, i) => ({
      night,
      session: places[i]?.session ?? null,
      ...event,
      source: EventSource.Resmed,
      outside_mask_on: places[i]?.outsideMaskOn ?? true,
    })),
    unknownLabels: [...unknown.values()],
  };
}

// Reads one EVE file's annotations. `readEdf` returns an empty list for a header-only file.
function readEve(
  edf: Pick<EdfFiles, "read">,
  zone: string,
  file: EveFile,
): ResultAsync<CheckedFile<FileAnnotations>, EdfFileError> {
  const { path } = file;

  return ResultAsync.fromPromise(edf.read(path, AIRSENSE.eve), fileError).map(
    ({ file: { header, annotations }, check }) => ({
      file: { path, start: toInstant(header.start, zone), annotations },
      check,
    }),
  );
}

// Adds a span event and logs a warning for each unknown label and for an AHI mismatch.
function report(span: OtelSpan, logger: Logger, placed: PlacedEvents, scored: ScoredNight): void {
  for (const { label, path, count } of placed.unknownLabels) {
    span.addEvent("ingest.unknown_event_label", {
      [ATTR_AIRWAY_EVENT_LABEL]: label,
      [ATTR_AIRWAY_FILE_PATH]: path,
      [ATTR_AIRWAY_EVENT_COUNT]: count,
    });
    logger.warn({ label, path, count }, "Unknown event label");
  }

  if (scored.ahi.outcome === AhiOutcome.Mismatch) {
    const { computed, machine } = scored.ahi;

    span.addEvent("ingest.ahi_mismatch", {
      [ATTR_AIRWAY_AHI_COMPUTED_TENTHS]: computed,
      ...(machine === null ? {} : { [ATTR_AIRWAY_AHI_MACHINE_TENTHS]: machine }),
    });
    logger.warn({ computed, machine }, "AHI mismatch");
  }
}

/** Scores a night from its EVE files. */
export class EventScorer {
  private readonly log: Logger;

  constructor(
    private readonly config: Pick<Config, "patient">,
    private readonly edf: Pick<EdfFiles, "read">,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "EventScorer" });
  }

  /**
   * Reads a night's EVE files, places the events in the night's sessions, and builds the night's
   * row. Adds a span event and logs a warning for each unknown label and for an AHI mismatch. The
   * method's span records the night, the number of EVE files, the number of events, and the result
   * of the AHI check. If an EVE file fails to read or parse, `score` returns an `EdfFileError`,
   * adds an `ingest.event_file_failed` span event, and logs the error.
   */
  @Traced()
  score(input: NightEvents): ResultAsync<ScoredEvents, EdfFileError> {
    const { night, zone, day, files, sessions } = input;
    const log = this.log.child({ night: night.toString() });
    const span = currentSpan();

    span.setAttributes({
      [ATTR_AIRWAY_NIGHT]: night.toString(),
      [ATTR_AIRWAY_EVENT_FILES]: files.length,
    });

    return ResultAsync.combine(files.map((file) => readEve(this.edf, zone, file)))
      .orElse((error) => {
        span.addEvent("ingest.event_file_failed", {
          [ATTR_AIRWAY_FILE_PATH]: error.path,
          [ATTR_ERROR_TYPE]: error.kind,
        });
        log.error({ error }, "EVE file failed to read or parse");

        return errAsync(error);
      })
      .map((read) => {
        const placed = toEvents(
          night,
          read.map(({ file }) => file),
          sessions.sessions,
        );
        const scored = nightRow({
          day,
          sessions,
          events: placed.events,
          ruleSet: ruleSetFor(night, this.config.patient),
        });

        span.setAttributes({
          [ATTR_AIRWAY_EVENTS]: placed.events.length,
          [ATTR_AIRWAY_AHI_CHECK]: scored.ahi.outcome,
        });
        report(span, log, placed, scored);

        return { ...scored, events: placed.events, checks: read.map(({ check }) => check) };
      });
  }
}
