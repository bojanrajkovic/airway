// Picks the records that a waveform window needs from one BRP or PLD file, and turns the records
// that were read into the pieces the viewer plots.
import {
  WaveformSignal,
  type WaveformPiece,
  type WaveformSeries,
} from "@airway/contract/api/waveform";
import { toInstant } from "@airway/contract/clock";
import { FileKind } from "@airway/contract/derived/values";
import {
  decimalsForStep,
  displayUnit,
  toDisplay,
  type ColumnUnit,
} from "@airway/contract/registry/units";
import { AIRSENSE, step } from "@airway/edf/airsense";
import type { EdfFileHeaders, EdfReadError, EdfSignalHeader } from "@airway/edf/header";
import { signalView, type RecordRange } from "@airway/edf/signals";
import { Result } from "neverthrow";
import type { EdfRecords } from "../ingest/edf.ts";
import { downsample, sampleSpan, type Buckets, type SampleClock } from "./downsample.ts";

/** Names the two kinds of file that hold the viewer's signals. */
export type WaveformFileKind = FileKind.Brp | FileKind.Pld;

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

// Returns the labels of the viewer's signals in a file of `kind`.
const labelsOf = (kind: WaveformFileKind): string[] =>
  SOURCES.filter((one) => one.kind === kind).map(({ header }) => header.label);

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

type Signal = { clock: SampleClock; perRecord: number };

// Returns the start time and spacing of `label`'s samples, from the file's own header. The file's
// start is on the device's clock.
function signalOf(file: EdfFileHeaders, label: string, zone: string): Signal | undefined {
  const perRecord = file.signals.find((one) => one.label === label)?.samplesPerRecord;

  return perRecord === undefined
    ? undefined
    : {
        perRecord,
        clock: {
          start: toInstant(file.header.start, zone),
          step: (file.header.recordSeconds * 1000) / perRecord,
        },
      };
}

/**
 * Returns the records of a `kind` file that hold the samples `window` needs. The range covers
 * whole buckets, so it can start before the window and end after it.
 */
export function recordsFor(
  kind: WaveformFileKind,
  window: Buckets,
  zone: string,
): (file: EdfFileHeaders) => Required<RecordRange> {
  return (file) => {
    const ranges = labelsOf(kind).flatMap((label) => {
      const signal = signalOf(file, label, zone);

      if (signal === undefined) {
        return [];
      }

      const { from, to } = sampleSpan(window, signal.clock);

      return [
        {
          fromRecord: Math.floor(from / signal.perRecord),
          toRecord: Math.ceil(to / signal.perRecord),
        },
      ];
    });

    return {
      fromRecord: Math.min(...ranges.map(({ fromRecord }) => fromRecord)),
      toRecord: Math.max(...ranges.map(({ toRecord }) => toRecord)),
    };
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

/** Pairs a signal with the piece that one file gives it. */
export type SignalPiece = { signal: WaveformSignal; piece: WaveformPiece };

/**
 * Downsamples the records read from a `kind` file into one piece per signal, in display units. A
 * signal has no piece when none of the file's samples are in the window. Returns `missing_signal`
 * when the file lacks one of the signals that the viewer reads from a `kind` file.
 */
export function piecesOf(
  kind: WaveformFileKind,
  { file, fromRecord, bytes }: EdfRecords,
  { window, zone }: { window: Buckets; zone: string },
): Result<SignalPiece[], EdfReadError> {
  return Result.combine(
    SOURCES.filter((one) => one.kind === kind).map(({ signal, header }) =>
      signalView(bytes, file, header.label).map((samples) => {
        const recorded = signalOf(file, header.label, zone);
        const piece =
          recorded === undefined
            ? undefined
            : downsample(
                { ...recorded.clock, first: fromRecord * recorded.perRecord, samples },
                window,
              );

        return piece === undefined
          ? []
          : [{ signal, piece: inDisplayUnit(piece, storedUnit(header)) }];
      }),
    ),
  ).map((pieces) => pieces.flat());
}
