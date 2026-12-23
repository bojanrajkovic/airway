import { createHash } from "node:crypto";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import type { CpapFile } from "@airway/synthetic/cpap-data";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import { FileInspector, type FileInspection } from "../../../src/ingest/files/inspect.ts";
import { capturingLogger, syntheticFolder, writeFolder } from "../../support/cpap-folder.ts";

const silent = pino({ level: "silent" });

const synthetic = (suffix: string): CpapFile => {
  const file = syntheticFolder(1).find(({ path }) => path.endsWith(suffix));

  if (file === undefined) {
    throw new Error(`expected a ${suffix} file`);
  }

  return file;
};

const brp = synthetic("_BRP.edf");
const missing = "DATALOG/20300101/missing_BRP.edf";
const sha256 = ({ bytes }: CpapFile): string => createHash("sha256").update(bytes).digest("hex");

const inspectorFor = async (files: readonly CpapFile[], logger = silent): Promise<FileInspector> =>
  new FileInspector(new CpapFolder(await writeFolder(files)), logger);

type Inspected = Extract<FileInspection, { kind: "inspected" }>;

function inspected(inspection: FileInspection | undefined): Inspected {
  if (inspection?.kind !== "inspected") {
    throw new Error("expected an inspected file");
  }

  return inspection;
}

describe("FileInspector.inspect", () => {
  it.each(["header", "both"] as const)(
    "reads a header longer than 256 bytes and checks the size on disk for a `%s` request",
    async (need) => {
      // A BRP header describes three signals, so it's 1,024 bytes long. A `header` request reads it
      // in two steps.
      const inspector = await inspectorFor([brp]);

      const [inspection] = await inspector.inspect([{ path: brp.path, need }]);

      const { header, sha256: hash } = inspected(inspection);
      expect(header?.header.headerBytes).toBe(1024);
      expect(header?.signals.map(({ label }) => label)).toEqual([
        "Flow.40ms",
        "Press.40ms",
        "Crc16",
      ]);
      expect(header?.size.verdict).toBe("read");
      expect(hash).toBe(need === "both" ? sha256(brp) : null);
    },
  );

  it("hashes a file that isn't EDF without parsing a header", async () => {
    const tgt = synthetic("Identification.tgt");
    const inspector = await inspectorFor([tgt]);

    expect(await inspector.inspect([{ path: tgt.path, need: "hash" }])).toEqual([
      { kind: "inspected", header: null, sha256: sha256(tgt) },
    ]);
  });

  it.each(["header", "both"] as const)(
    "returns bad_format and the path when a `%s` request reads a file that's cut off inside its header",
    async (need) => {
      const inspector = await inspectorFor([{ ...brp, bytes: brp.bytes.subarray(0, 500) }]);

      expect(await inspector.inspect([{ path: brp.path, need }])).toMatchObject([
        {
          kind: "failed",
          reason: "bad_format",
          error: { path: brp.path, reason: { kind: "header_too_short", headerBytes: 1024 } },
        },
      ]);
    },
  );

  it.each(["header", "hash", "both"] as const)(
    "returns and logs read_failed when the file in a `%s` request is missing, and still inspects the other files",
    async (need) => {
      const { logger, lines } = capturingLogger();
      const inspector = await inspectorFor([brp], logger);

      const results = await inspector.inspect([
        { path: missing, need },
        { path: brp.path, need },
      ]);

      expect(results).toMatchObject([
        { kind: "failed", reason: "read_failed" },
        { kind: "inspected" },
      ]);
      expect(lines).toMatchObject([
        {
          level: "warn",
          msg: "file not read; retrying next poll",
          path: missing,
          err: { kind: "read_failed", cause: { code: "ENOENT" } },
        },
      ]);
    },
  );
});
