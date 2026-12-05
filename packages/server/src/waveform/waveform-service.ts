// Reads what the waveform viewer shows. docs/waveforms.md describes it.
import type { Cell } from "@airway/contract/api/query";
import type { WaveformEvent, WaveformNight, WaveformOverview } from "@airway/contract/api/waveform";
import { EventType } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { err, ok, type ResultAsync } from "neverthrow";
import type { QueryRunner, RunError } from "../query/run.ts";
import { inSpanAsync } from "../telemetry.ts";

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

const EVENT_TYPES = valuesOf(EventType);

/** Reports why a waveform read failed. `not_found` means airway has no data for the night. */
export type WaveformError = RunError | { kind: "not_found" };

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

export class WaveformService {
  readonly #runner: QueryRunner;

  constructor(runner: QueryRunner) {
    this.#runner = runner;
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
