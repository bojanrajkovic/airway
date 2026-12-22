import { describe, expect, it } from "vitest";
import { readEdf } from "../src/file.ts";
import { EdfFormat, EdfFormatError } from "../src/header.ts";
import {
  annotated,
  annotationFile,
  crc16,
  file,
  flow,
  flowFile,
  flowPressFile,
  plain,
  withSamples,
  withTals,
} from "./bytes.ts";

const TIMEKEEPING = "+0\x14\x14\0";

describe("readEdf", () => {
  it("reads a signal file's headers and every data signal's samples", () => {
    const bytes = withSamples(plain(), [
      [1, -50, 0],
      [32767, -32768, 0],
    ]);
    const read = readEdf(bytes, flowFile);

    expect(read.header).toMatchObject({ format: "EDF", recordSeconds: 60, declaredRecords: 2 });
    expect(read.signals.map(({ label }) => label)).toEqual(["Flow.40ms", "Crc16"]);
    expect(read.records).toBe(2);
    // Each record stores 0 as its Crc16, so both records fail the check.
    expect(read.badRecords).toEqual([0, 1]);
    expect(read.warnings).toEqual([]);
    expect(Object.keys(read.samples)).toEqual(["Flow.40ms"]);
    // The file's own header gives the scale: -655.36 + (digital + 32768) × 0.02.
    expect(Array.from(read.samples["Flow.40ms"])).toEqual([
      expect.closeTo(0.02, 10),
      expect.closeTo(-1, 10),
      expect.closeTo(655.34, 10),
      expect.closeTo(-655.36, 10),
    ]);
  });

  it("reads a file that declares a signal that the file type doesn't list", () => {
    const fields = plain({
      records: "1",
      signals: [flow, { ...flow, label: "Press.40ms" }, crc16],
    });
    const read = readEdf(withSamples(fields, [[1, -50, 7, 8, 0]]), flowFile);

    expect(read.signals).toHaveLength(3);
    expect(Object.keys(read.samples)).toEqual(["Flow.40ms"]);
    expect(read.samples["Flow.40ms"]).toHaveLength(2);
  });

  it("decodes only the data signals named in labels", () => {
    const fields = plain({
      records: "1",
      signals: [flow, { ...flow, label: "Press.40ms" }, crc16],
    });
    const read = readEdf(withSamples(fields, [[1, -50, 7, 8, 0]]), flowPressFile, ["Press.40ms"]);

    expect(Object.keys(read.samples)).toEqual(["Press.40ms"]);
    expect(read.samples["Press.40ms"]).toHaveLength(2);
    // @ts-expect-error -- samples contains only the labels passed to readEdf
    expect(read.samples["Flow.40ms"]).toBeUndefined();
  });

  it("reads an annotation file's annotations", () => {
    const bytes = withTals(annotated(1), [`${TIMEKEEPING}+10\x1530\x14Hypopnea\x14\0`]);
    const read = readEdf(bytes, annotationFile);

    expect(read.records).toBe(1);
    expect(read.annotations).toEqual([{ onset: 10, duration: 30, label: "Hypopnea" }]);
  });

  it("reads a file that holds only a header as a file with no records", () => {
    const signals = readEdf(file(plain({ records: "0" }), 0), flowFile);
    const annotations = readEdf(file(annotated(0), 0), annotationFile);

    expect(signals.records).toBe(0);
    expect(signals.samples["Flow.40ms"]).toHaveLength(0);
    expect(annotations.annotations).toEqual([]);
  });

  it("rejects a file whose format differs from the file type's", () => {
    const bytes = withSamples(plain(), [[1, 2, 0]]);

    expect(() => readEdf(bytes, annotationFile)).toThrow(
      new EdfFormatError({
        kind: "format_mismatch",
        expected: EdfFormat.EdfPlusD,
        got: EdfFormat.Edf,
      }),
    );
  });

  it("rejects a file whose record length differs from the file type's", () => {
    const bytes = withSamples(plain({ recordSeconds: "30.00" }), [[1, 2, 0]]);

    expect(() => readEdf(bytes, flowFile)).toThrow(
      new EdfFormatError({ kind: "record_length_mismatch", expected: 60, got: 30 }),
    );
  });

  it("rejects a file that lacks one of the file type's signals", () => {
    const bytes = withSamples(plain({ signals: [{ ...flow, label: "Press.40ms" }, crc16] }), [
      [1, 2, 0],
    ]);

    expect(() => readEdf(bytes, flowFile)).toThrow(
      new EdfFormatError({ kind: "missing_signal", label: "Flow.40ms" }),
    );
  });

  it("rejects a file that ends partway through a record", () => {
    expect(() => readEdf(file(plain(), 9), flowFile)).toThrow(
      new EdfFormatError({ kind: "size_rejected", reason: "truncated" }),
    );
  });
});
