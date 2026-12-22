import { pino } from "pino";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { beforeEach, describe, expect, it } from "vitest";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { AIRSENSE } from "@airway/edf/airsense";
import { readHeader } from "@airway/edf/header";
import type { CpapFile } from "@airway/synthetic/cpap-data";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import { EdfFiles } from "../../../src/ingest/files/edf.ts";
import { capturingLogger, syntheticFolder, writeFolder } from "../../support/cpap-folder.ts";

const silent = pino({ level: "silent" });

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

const spanNamed = (name: string): ReadableSpan | undefined =>
  spans.getFinishedSpans().find((span) => span.name === name);

const brp = (): CpapFile => {
  const file = syntheticFolder(1).find(({ path }) => path.endsWith("_BRP.edf"));

  if (file === undefined) {
    throw new Error("expected a BRP file");
  }

  return file;
};

// Returns `file` with the recording field's Startdate moved to another day, so `readHeader`
// reports a `startdate_mismatch`.
function withStartdateMismatch(file: CpapFile): CpapFile {
  const bytes = file.bytes.slice();
  // The recording field starts at byte 88.
  const recording = new TextDecoder().decode(bytes.subarray(88, 168));
  const changed = recording.replace(
    /Startdate (\d{2})/v,
    (_, day: string) => `Startdate ${day === "01" ? "02" : "01"}`,
  );
  bytes.set(new TextEncoder().encode(changed), 88);

  return { ...file, bytes };
}

describe("EdfFiles.readHeader", () => {
  it("sets the path, format, verdict, and record count on the EdfFiles.readHeader span", async () => {
    const file = brp();
    const edf = new EdfFiles(new CpapFolder(await writeFolder([file])), silent);
    const { size } = await edf.readHeader(file.path);

    expect(size.verdict).toBe("read");
    expect(spanNamed("EdfFiles.readHeader")?.attributes).toEqual({
      "airway.file.path": file.path,
      "edf.format": "EDF",
      "edf.verdict": "read",
      "edf.records": size.verdict === "read" ? size.records : -1,
      "edf.header_count": "matches",
      "edf.warning_count": 0,
    });
  });

  it("records a rejected file's verdict without a record count", async () => {
    const file = brp();
    const cut = { ...file, bytes: file.bytes.subarray(0, file.bytes.length - 100) };
    await new EdfFiles(new CpapFolder(await writeFolder([cut])), silent).readHeader(file.path);

    const span = spanNamed("EdfFiles.readHeader");
    expect(span?.attributes["edf.verdict"]).toBe("reject");
    expect(span?.attributes).not.toHaveProperty("edf.records");
  });

  it("logs each header warning with the file's path", async () => {
    const file = withStartdateMismatch(brp());
    const { logger, lines } = capturingLogger();
    await new EdfFiles(new CpapFolder(await writeFolder([file])), logger).readHeader(file.path);

    const [warning] = readHeader(file.bytes).warnings;
    const span = spanNamed("EdfFiles.readHeader");
    expect(span?.attributes["edf.warning_count"]).toBe(1);
    expect(span?.events.map(({ name, attributes }) => ({ name, attributes }))).toEqual([
      {
        name: "edf.warning",
        attributes: {
          "edf.warning.kind": "startdate_mismatch",
          "edf.warning.header_date": warning?.headerDate.toString(),
          "edf.warning.startdate": warning?.startdate.toString(),
        },
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "warn",
      module: "EdfFiles",
      path: file.path,
      warning: { kind: "startdate_mismatch" },
    });
  });

  it("sets error.type to read_failed when the file can't be read", async () => {
    const edf = new EdfFiles(new CpapFolder("/cpap-data"), silent);

    await expect(edf.readHeader("DATALOG/20300101/missing_BRP.edf")).rejects.toThrow();

    expect(spanNamed("EdfFiles.readHeader")?.attributes["error.type"]).toBe("read_failed");
  });
});

describe("EdfFiles.read", () => {
  it("sets the path, format, record count, and checksum results on the EdfFiles.read span", async () => {
    const file = brp();
    const edf = new EdfFiles(new CpapFolder(await writeFolder([file])), silent);
    const read = await edf.read(file.path, AIRSENSE.brp);

    expect(spanNamed("EdfFiles.read")?.attributes).toEqual({
      "airway.file.path": file.path,
      "edf.format": "EDF",
      "edf.records": read.file.records,
      "edf.warning_count": 0,
      "edf.checksum": "unchecked",
      "edf.bad_records": 0,
    });
  });

  it("counts header warnings without logging them again", async () => {
    const file = withStartdateMismatch(brp());
    const { logger, lines } = capturingLogger();
    await new EdfFiles(new CpapFolder(await writeFolder([file])), logger).read(
      file.path,
      AIRSENSE.brp,
    );

    expect(spanNamed("EdfFiles.read")?.attributes["edf.warning_count"]).toBe(1);
    expect(lines).toEqual([]);
  });

  it("sets error.type to read_failed when the file can't be read", async () => {
    const edf = new EdfFiles(new CpapFolder("/cpap-data"), silent);

    await expect(edf.read("DATALOG/20300101/missing_BRP.edf", AIRSENSE.brp)).rejects.toThrow();

    expect(spanNamed("EdfFiles.read")?.attributes["error.type"]).toBe("read_failed");
  });

  it("sets error.type to the format error's kind and includes the reason in the exception event", async () => {
    const file = brp();
    const edf = new EdfFiles(new CpapFolder(await writeFolder([file])), silent);

    await expect(edf.read(file.path, AIRSENSE.pld)).rejects.toThrow();

    const span = spanNamed("EdfFiles.read");
    expect(span?.attributes["error.type"]).toBe("missing_signal");
    expect(span?.events[0]?.attributes?.["exception.message"]).toContain('"label":"MaskPress.2s"');
  });
});
