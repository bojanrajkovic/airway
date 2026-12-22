// Turns a night's recording files into the pieces that the viewer plots for one window.
import type { WaveformEvent } from "@airway/contract/api/waveform";
import { toInstant } from "@airway/contract/clock";
import { FileKind } from "@airway/contract/derived/values";
import {
  decimalsForStep,
  displayUnit,
  toDisplay,
  type ColumnUnit,
} from "@airway/contract/registry/units";
import { AIRSENSE, step } from "@airway/edf/airsense";
import {
  EdfFormatError,
  type EdfFileHeaders,
  type EdfFormatReason,
  type EdfSignalHeader,
} from "@airway/edf/header";
import { signalView } from "@airway/edf/signals";
import { Result } from "neverthrow";
import { downsample, type Buckets, type Run, type SampleClock } from "./downsample.ts";
import { eventsIn } from "./events.ts";
import {
  WaveformSignal,
  type WaveformData,
  type WaveformPiece,
  type WaveformSeries,
} from "./model.ts";
import type { NightRecording, WaveformFileKind } from "./recordings.ts";

type Source = { signal: WaveformSignal; kind: WaveformFileKind; header: EdfSignalHeader };

const source = (
  signal: WaveformSignal,
  kind: WaveformFileKind,
  label: string,
): Source | undefined => {
  const header = AIRSENSE[kind].signals.find((one) => one.label === label);

  return header === undefined ? undefined : { signal, kind, header };
};

// Flow and pressure are BRP's 25 Hz signals. Leak and flow limitation are among PLD's 2 s signals.
const SOURCES: readonly Source[] = [
  source(WaveformSignal.Flow, FileKind.Brp, "Flow.40ms"),
  source(WaveformSignal.Pressure, FileKind.Brp, "Press.40ms"),
  source(WaveformSignal.Leak, FileKind.Pld, "Leak.2s"),
  source(WaveformSignal.FlowLimitation, FileKind.Pld, "FlowLim.2s"),
].flatMap((one) => one ?? []);

const storedUnit = (header: EdfSignalHeader): ColumnUnit => ({
  unit: header.unit,
  decimals: decimalsForStep(step(header)),
});

function seriesOf(signal: WaveformSignal): WaveformSeries {
  const header = SOURCES.find((one) => one.signal === signal)?.header;

  return {
    unit: header === undefined ? "" : displayUnit(storedUnit(header)).unit,
    pieces: [],
  };
}

/** Returns every signal with its display unit and an empty list of pieces. */
export const emptySeries = (): Record<WaveformSignal, WaveformSeries> => ({
  [WaveformSignal.Flow]: seriesOf(WaveformSignal.Flow),
  [WaveformSignal.Pressure]: seriesOf(WaveformSignal.Pressure),
  [WaveformSignal.Leak]: seriesOf(WaveformSignal.Leak),
  [WaveformSignal.FlowLimitation]: seriesOf(WaveformSignal.FlowLimitation),
});

// Returns the start time and spacing of `label`'s samples, from the file's own header. The file's
// start is on the device's clock.
function clockOf(file: EdfFileHeaders, label: string, zone: string): SampleClock | undefined {
  const perRecord = file.signals.find((one) => one.label === label)?.samplesPerRecord;

  return perRecord === undefined
    ? undefined
    : {
        start: toInstant(file.header.start, zone),
        step: (file.header.recordSeconds * 1000) / perRecord,
      };
}

// Converts a piece's values from the signal's stored unit to its display unit.
function inDisplayUnit(piece: WaveformPiece, stored: ColumnUnit): WaveformPiece {
  const convert = (values: readonly number[]): number[] =>
    values.map((value) => toDisplay(value, stored));

  return piece.kind === "range"
    ? { ...piece, min: convert(piece.min), max: convert(piece.max) }
    : { ...piece, values: convert(piece.values) };
}

/**
 * Holds one signal's samples from one recording file. `stored` is the unit that the file stores
 * the samples in.
 */
export type SignalRun = { signal: WaveformSignal; stored: ColumnUnit; run: Run };

/** Returns `error.reason` when `error` is an `EdfFormatError`, and rethrows any other error. */
export function formatReason(error: unknown): EdfFormatReason {
  if (error instanceof EdfFormatError) {
    return error.reason;
  }

  throw error;
}

/**
 * Returns a run for each signal that the viewer reads from a file of the recording's kind. `zone`
 * is the zone of the device's clock. Returns `missing_signal` when the file lacks one of those
 * signals.
 */
export function signalRuns(
  { kind, file, records }: NightRecording,
  zone: string,
): Result<SignalRun[], EdfFormatReason> {
  return Result.fromThrowable(
    () =>
      SOURCES.filter((one) => one.kind === kind).flatMap(({ signal, header }): SignalRun[] => {
        const samples = signalView(records, file, header.label);
        const clock = clockOf(file, header.label, zone);

        return clock === undefined
          ? []
          : [{ signal, stored: storedUnit(header), run: { ...clock, samples } }];
      }),
    formatReason,
  )();
}

/**
 * Returns each signal's pieces for `window` in display units, and the events in `events` that
 * `eventsIn` returns for the window. A signal has one piece for each run that has samples in the
 * window.
 */
export function windowData(
  runs: readonly SignalRun[],
  window: Buckets,
  events: readonly WaveformEvent[],
): WaveformData {
  const signals = emptySeries();

  for (const { signal, stored, run } of runs) {
    const piece = downsample(run, window);

    if (piece !== undefined) {
      signals[signal].pieces.push(inDisplayUnit(piece, stored));
    }
  }

  for (const series of Object.values(signals)) {
    series.pieces.sort((a, b) => Temporal.Instant.compare(a.start, b.start));
  }

  return {
    signals,
    events: eventsIn(events, window),
  };
}
