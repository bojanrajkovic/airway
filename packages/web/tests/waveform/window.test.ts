import type { WaveformEvent } from "@airway/contract/api/waveform";
import { FileKind } from "@airway/contract/derived/values";
import { EdfFormatError, readHeader } from "@airway/edf/header";
import { readRecords } from "@airway/edf/signals";
import { describe, expect, it } from "vitest";
import { WaveformSignal } from "../../src/waveform/model.ts";
import { readRecording } from "../../src/waveform/recordings.ts";
import { buildSignalRuns, buildWindowData } from "../../src/waveform/window.ts";
import { RECORDING_FILES, ROWS, RUNS, ZONE } from "../support/recordings.ts";

// The first recording of the night that is at least 20 minutes long.
const SEGMENT = ROWS.segments.find(({ ts, ended_at }) => ts.until(ended_at).total("minutes") >= 20);
const START = SEGMENT?.ts ?? Temporal.Instant.from("2030-01-08T03:00:00Z");
const EVENTS: WaveformEvent[] = ROWS.events.map(
  ({ ts, type, duration, outside_mask_on, excluded_by }) => ({
    ts,
    type,
    duration:
      duration === null
        ? null
        : Temporal.Duration.from({ milliseconds: Math.round(duration * 1000) }),
    outsideMaskOn: outside_mask_on,
    excludedBy: excluded_by,
  }),
);

const window = (
  from: Temporal.Instant,
  minutes: number,
  buckets = 100,
): ReturnType<typeof buildWindowData> =>
  buildWindowData(RUNS, { from, to: from.add({ minutes }), buckets }, EVENTS);

const byTime = (a: Temporal.Instant, b: Temporal.Instant): number => Temporal.Instant.compare(a, b);

describe("buildSignalRuns", () => {
  it("throws an EdfFormatError for a file that lacks one of the viewer's signals", () => {
    const brp = RECORDING_FILES.find(({ kind }) => kind === FileKind.Brp);
    const recording = readRecording(FileKind.Brp, brp?.bytes ?? new Uint8Array());
    const withoutPressure = {
      ...recording,
      file: {
        ...recording.file,
        signals: recording.file.signals.filter(({ label }) => label !== "Press.40ms"),
      },
    };

    expect(() => buildSignalRuns(withoutPressure, ZONE)).toThrow(
      new EdfFormatError({ kind: "missing_signal", label: "Press.40ms" }),
    );
  });
});

describe("buildWindowData", () => {
  it("returns flow ranges and raw leak samples, both in L/min, for five minutes of one file", () => {
    const from = START.add({ minutes: 10 });
    const { signals } = window(from, 5);
    const [flow] = signals.flow.pieces;
    const [leak] = signals.leak.pieces;
    const stored = ROWS.samples
      .filter(
        ({ ts }) =>
          Temporal.Instant.compare(ts, from) >= 0 &&
          Temporal.Instant.compare(ts, from.add({ minutes: 5 })) < 0,
      )
      .map(({ signals: { leak: value } }) => (value ?? Number.NaN) * 60);

    expect(Object.values(WaveformSignal).map((name) => signals[name].pieces.length)).toEqual([
      1, 1, 1, 1,
    ]);
    expect(Object.values(WaveformSignal).map((name) => signals[name].unit)).toEqual([
      "L/min",
      "cmH₂O",
      "L/min",
      "",
    ]);
    // 7,500 flow samples in 100 buckets is 75 samples, or 3 s, per bucket.
    expect(flow).toMatchObject({ kind: "range", step: 3000 });
    // 150 leak samples in 100 buckets is fewer than two per bucket.
    expect(leak).toMatchObject({ kind: "samples", start: from, step: 2000 });
    expect(stored).toHaveLength(150);
    expect(leak?.kind === "samples" && leak.values).toEqual(
      stored.map((value): unknown => expect.closeTo(value, 6)),
    );
  });

  it("returns each bucket's lowest and highest pressure from the BRP file", () => {
    const from = START.add({ minutes: 10 });
    const [pressure] = window(from, 5).signals.pressure.pieces;
    const path = ROWS.files.find(
      ({ kind, segment }) => kind === FileKind.Brp && segment === SEGMENT?.segment,
    )?.path;
    const bytes = RECORDING_FILES.find((file) => file.path === path)?.bytes ?? new Uint8Array();
    const file = readHeader(bytes);
    const { "Press.40ms": stored } = readRecords(bytes.subarray(file.header.headerBytes), file, [
      "Press.40ms",
    ]);
    // The window starts 10 minutes, or 15,000 samples, into the file. A bucket holds 75 samples.
    const buckets = Array.from({ length: 100 }, (_, i) =>
      Array.from(stored.subarray(15_000 + 75 * i, 15_075 + 75 * i)),
    );

    expect(pressure).toMatchObject({ kind: "range", start: from, step: 3000 });
    expect(pressure?.kind === "range" && pressure.min).toEqual(
      buckets.map((values): unknown => expect.closeTo(Math.min(...values), 6)),
    );
    expect(pressure?.kind === "range" && pressure.max).toEqual(
      buckets.map((values): unknown => expect.closeTo(Math.max(...values), 6)),
    );
  });

  it("returns one flow piece per BRP file, in time order, for the whole night", () => {
    const first = ROWS.segments.map(({ ts }) => ts).toSorted(byTime)[0] ?? START;
    const { flow } = window(first, 24 * 60, 1000).signals;
    const starts = flow.pieces.map(({ start }) => start);

    expect(flow.pieces).toHaveLength(
      RECORDING_FILES.filter(({ kind }) => kind === FileKind.Brp).length,
    );
    expect(starts).toEqual(starts.toSorted(byTime));
  });

  it("returns the event that starts before the window and ends inside it", () => {
    const event = EVENTS.find(
      ({ duration }) => duration !== null && duration.total("seconds") >= 4,
    );
    const from = event?.ts.add({ seconds: 2 }) ?? START;
    const { events } = buildWindowData(
      RUNS,
      { from, to: from.add({ seconds: 1 }), buckets: 100 },
      EVENTS,
    );

    expect(event).toBeDefined();
    expect(events).toEqual([event]);
  });

  it("returns empty lists of pieces and no events for a window after the night's last recording", () => {
    const last = ROWS.segments
      .map(({ ended_at }) => ended_at)
      .toSorted(byTime)
      .at(-1);
    const { signals, events } = window(last?.add({ hours: 1 }) ?? START, 5);

    expect(Object.values(signals).flatMap(({ pieces }) => pieces)).toEqual([]);
    expect(events).toEqual([]);
  });
});
