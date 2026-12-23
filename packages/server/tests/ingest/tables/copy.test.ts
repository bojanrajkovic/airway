import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PLD_SAMPLE_COLUMNS } from "@airway/contract/registry/signals";
import type { BreathBlock } from "../../../src/ingest/night/breaths.ts";
import {
  generateBinaryCopy,
  encodeBreathRows,
  encodeSampleRows,
  SAMPLE_COLUMNS,
} from "../../../src/ingest/tables/copy.ts";
import type { SampleBlock } from "../../../src/ingest/night/samples.ts";

const night = Temporal.PlainDate.from("2030-01-07");
const ts = Float64Array.of(Date.parse("2030-01-08T02:00:00Z"), Date.parse("2030-01-08T02:00:02Z"));
// Binary COPY counts days and microseconds from 2000-01-01 UTC.
const days = (date: string): number => Date.parse(date) / 86_400_000 - 10_957;
const micros = (instant: string): bigint => BigInt(Date.parse(instant) - 946_684_800_000) * 1000n;

/** Splits binary COPY tuples into rows of fields. A null field has the length -1. */
function tuples(rows: Buffer): (Buffer | null)[][] {
  const result: (Buffer | null)[][] = [];
  let at = 0;

  while (at < rows.length) {
    const fields = rows.readInt16BE(at);
    const row: (Buffer | null)[] = [];
    at += 2;

    for (let field = 0; field < fields; field += 1) {
      const length = rows.readInt32BE(at);
      at += 4;
      row.push(length === -1 ? null : rows.subarray(at, at + length));
      at += Math.max(length, 0);
    }

    result.push(row);
  }

  return result;
}

/** Reads the night, segment, session, and time that start every row. */
const key = (row: (Buffer | null)[]): unknown[] => [
  row[0]?.readInt32BE(),
  row[1]?.readInt16BE(),
  row[2]?.readInt16BE(),
  row[3]?.readBigInt64BE(),
];

describe("encodeSampleRows", () => {
  it("writes one tuple per row in SAMPLE_COLUMNS order, with NaN as null", () => {
    const column = (i: number): Float64Array => Float64Array.of(i + 0.4, Number.NaN);
    const signals = {
      mask_pressure: column(0),
      pressure: column(1),
      epr_pressure: column(2),
      leak: column(3),
      respiratory_rate: column(4),
      tidal_volume: column(5),
      minute_ventilation: column(6),
      snore: column(7),
      flow_limitation: column(8),
    };
    const block: SampleBlock = { segment: 2, session: 1, ts, signals };
    const [first = [], second = []] = tuples(encodeSampleRows(night, block));

    expect([first.length, second.length]).toEqual([SAMPLE_COLUMNS.length, SAMPLE_COLUMNS.length]);
    expect(key(first)).toEqual([days("2030-01-07"), 2, 1, micros("2030-01-08T02:00:00Z")]);
    expect(key(second)).toEqual([days("2030-01-07"), 2, 1, micros("2030-01-08T02:00:02Z")]);
    expect(first.slice(4).map((field) => field?.readDoubleBE())).toEqual(
      PLD_SAMPLE_COLUMNS.map((_, i) => i + 0.4),
    );
    expect(second.slice(4)).toEqual(PLD_SAMPLE_COLUMNS.map(() => null));
  });
});

describe("encodeBreathRows", () => {
  const breath = (start: string): BreathBlock => ({
    segment: 1,
    session: 3,
    ts: Float64Array.of(Date.parse(start)),
    duration: Float64Array.of(3.2),
    amplitude: Float64Array.of(0.62),
    inspiratory_volume: Float64Array.of(0.31),
  });

  it("writes each breath's time, duration, amplitude, and volume", () => {
    const [row = []] = tuples(encodeBreathRows(night, breath("2030-01-08T02:00:00Z")));

    expect(key(row)).toEqual([days("2030-01-07"), 1, 3, micros("2030-01-08T02:00:00Z")]);
    expect(row.slice(4).map((field) => field?.readDoubleBE())).toEqual([3.2, 0.62, 0.31]);
  });

  it("writes a date and a time before 2000 as negative numbers", () => {
    const [row = []] = tuples(
      encodeBreathRows(Temporal.PlainDate.from("1999-12-31"), breath("1999-12-31T23:59:59.960Z")),
    );

    expect(key(row)).toEqual([-1, 1, 3, -40_000n]);
  });

  it("drops a fraction of a millisecond from a time", () => {
    const block = { ...breath("2030-01-08T02:00:00Z") };
    block.ts = Float64Array.of(Date.parse("2030-01-08T02:00:00Z") + 0.7);
    const [row = []] = tuples(encodeBreathRows(night, block));

    expect(row[3]?.readBigInt64BE()).toBe(micros("2030-01-08T02:00:00Z"));
  });
});

describe("encodeBreathRows and encodeSampleRows", () => {
  // `encode` uses one function for a block without a NaN and another for a block with a NaN.
  const anyValue = fc.oneof(
    { weight: 20, arbitrary: fc.double({ noNaN: true }) },
    { weight: 1, arbitrary: fc.constant(Number.NaN) },
  );
  // simdkit processes 1,024 values at a time, so the long blocks reach its second pass.
  const anyCount = fc.oneof(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 1100, max: 1300 }));
  const anyBlock = anyCount.chain((count) => {
    const column = (value: fc.Arbitrary<number>): fc.Arbitrary<Float64Array> =>
      fc.array(value, { minLength: count, maxLength: count }).map((v) => Float64Array.from(v));

    return fc.record({
      segment: fc.integer({ min: 0, max: 32_767 }),
      session: fc.integer({ min: 0, max: 32_767 }),
      // Times from 1970 to 2100, some with a fraction of a millisecond.
      ts: column(fc.double({ min: 0, max: 4.1e12, noNaN: true })),
      duration: column(fc.double({ noNaN: true })),
      amplitude: column(anyValue),
      inspiratory_volume: column(anyValue),
    });
  });
  const nullIfNaN = (value: number): number | null => (Number.isNaN(value) ? null : value);

  it("writes every row's key and doubles, with NaN as null, for any block", async () => {
    await fc.assert(
      fc.property(anyBlock, (block) => {
        const rows = tuples(encodeBreathRows(night, block));

        expect(rows.map(key)).toEqual(
          Array.from(block.ts, (ms) => [
            days("2030-01-07"),
            block.segment,
            block.session,
            BigInt(Math.trunc(ms) - 946_684_800_000) * 1000n,
          ]),
        );
        // `toEqual` compares numbers with `Object.is`, so -0 differs from 0.
        expect(
          rows.map((row) => row.slice(4).map((field) => field?.readDoubleBE() ?? null)),
        ).toEqual(
          Array.from(block.ts, (_, i) => [
            block.duration[i],
            nullIfNaN(block.amplitude[i] ?? Number.NaN),
            nullIfNaN(block.inspiratory_volume[i] ?? Number.NaN),
          ]),
        );
      }),
    );
  });
});

describe("generateBinaryCopy", () => {
  it("puts the format's header before the rows and its trailer after them", () => {
    const rows = [Buffer.from([1, 2]), Buffer.from([3])];

    expect(Buffer.concat([...generateBinaryCopy(rows)])).toEqual(
      Buffer.concat([
        Buffer.from("PGCOPY\nÿ\r\n\0", "latin1"),
        Buffer.alloc(8),
        ...rows,
        Buffer.from([0xff, 0xff]),
      ]),
    );
  });
});
