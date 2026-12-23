import { pino } from "pino";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { beforeEach, describe, expect, it } from "vitest";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { readHeader } from "@airway/edf/header";
import type { CpapFile } from "@airway/synthetic/cpap-data";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import { FileInspector } from "../../../src/ingest/files/inspect.ts";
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

const readSpan = (): ReadableSpan | undefined =>
  spans.getFinishedSpans().find(({ name }) => name === "FileInspector.read");

const brp = (): CpapFile => {
  const file = syntheticFolder(1).find(({ path }) => path.endsWith("_BRP.edf"));

  if (file === undefined) {
    throw new Error("expected a BRP file");
  }

  return file;
};

const inspectorFor = async (files: readonly CpapFile[], logger = silent): Promise<FileInspector> =>
  new FileInspector(new CpapFolder(await writeFolder(files)), logger);

describe("the FileInspector.read span", () => {
  it.each(["header", "both"] as const)(
    "records the path, format, verdict, and record count for a `%s` request",
    async (need) => {
      const file = brp();
      const { size } = readHeader(file.bytes);
      const inspector = await inspectorFor([file]);

      await inspector.inspect([{ path: file.path, need }]);

      expect(readSpan()?.attributes).toEqual({
        "airway.file.path": file.path,
        "edf.format": "EDF",
        "edf.verdict": "read",
        "edf.records": size.verdict === "read" ? size.records : -1,
        "edf.header_count": "matches",
        "edf.warning_count": 0,
      });
    },
  );

  it("records only the path for a `hash` request", async () => {
    const file = brp();
    const inspector = await inspectorFor([file]);

    await inspector.inspect([{ path: file.path, need: "hash" }]);

    expect(readSpan()?.attributes).toEqual({ "airway.file.path": file.path });
  });

  it("records a rejected file's verdict and omits the record count", async () => {
    const file = brp();
    const cut = { ...file, bytes: file.bytes.subarray(0, file.bytes.length - 100) };
    const inspector = await inspectorFor([cut]);

    await inspector.inspect([{ path: file.path, need: "both" }]);

    expect(readSpan()?.attributes["edf.verdict"]).toBe("reject");
    expect(readSpan()?.attributes).not.toHaveProperty("edf.records");
  });

  it("records an event for each header warning, and the inspector logs the warning with the file's path", async () => {
    const file = withStartdateMismatch(brp());
    const { logger, lines } = capturingLogger();
    const inspector = await inspectorFor([file], logger);

    await inspector.inspect([{ path: file.path, need: "both" }]);

    const [warning] = readHeader(file.bytes).warnings;
    expect(readSpan()?.attributes["edf.warning_count"]).toBe(1);
    expect(readSpan()?.events.map(({ name, attributes }) => ({ name, attributes }))).toEqual([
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
      module: "FileInspector",
      path: file.path,
      warning: { kind: "startdate_mismatch" },
    });
  });

  it("sets error.type to read_failed when the file can't be read", async () => {
    const inspector = new FileInspector(new CpapFolder("/cpap-data"), silent);

    await inspector.inspect([{ path: "DATALOG/20300101/missing_BRP.edf", need: "both" }]);

    expect(readSpan()?.attributes["error.type"]).toBe("read_failed");
  });
});
