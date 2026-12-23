import { pino } from "pino";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { beforeEach, describe, expect, it } from "vitest";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { AIRSENSE } from "@airway/edf/airsense";
import type { CpapFile } from "@airway/synthetic/cpap-data";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import { EdfFiles } from "../../../src/ingest/files/edf.ts";
import {
  capturingLogger,
  syntheticFolder,
  withStartdateMismatch,
  writeFolder,
} from "../../support/cpap-folder.ts";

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
