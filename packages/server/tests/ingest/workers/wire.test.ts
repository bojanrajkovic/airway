import { describe, expect, it } from "vitest";
import { transformer } from "@airway/contract/transformer";
import { toNightFailed, type NightResult } from "../../../src/ingest/night/night.ts";
import { ReadFailed } from "../../../src/cpap-folder.ts";
import {
  decodeInspection,
  decodeNight,
  encodeInspection,
  encodeNight,
} from "../../../src/ingest/workers/wire.ts";
import { readHeader } from "@airway/edf/header";
import {
  computationFor,
  folderCore,
  nightTasks,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";

describe("encodeNight", () => {
  // Serializes a result to text through superjson, because toEqual treats any two Temporal
  // values of the same type as equal.
  const asText = ({ samples, breaths, ...rest }: NightResult): string =>
    JSON.stringify([transformer.serialize(rest), samples, breaths], (_, value: unknown) =>
      value instanceof Float64Array ? Array.from(value) : value,
    );

  it("round-trips a result through structured cloning with its buffers transferred, Temporal values included", async () => {
    const synthetic = synthesizedNights([], 1);
    const [task] = nightTasks(synthetic);

    if (task === undefined) {
      throw new Error("expected a night");
    }

    const night = await computationFor(folderCore(await writeFolder(synthetic.files))).compute(
      task,
    );
    const expected = asText(night);
    const { wire, transfer } = encodeNight({ kind: "computed", night });

    expect(transfer.length).toBeGreaterThan(0);

    const decoded = decodeNight(structuredClone(wire, { transfer }));

    if (decoded.kind === "failed") {
      throw new Error("expected a computed night");
    }

    const back = decoded.night;

    expect(back.night).toBeInstanceOf(Temporal.PlainDate);
    expect(back.scored.events[0]?.ts).toBeInstanceOf(Temporal.Instant);
    expect(asText(back)).toBe(expected);
  });

  it("round-trips a failed night's reason, path, and error, including the error's message, stack, and cause", () => {
    const cause = new Error("ENOENT: no such file or directory");
    const error = new ReadFailed("DATALOG/20300101/a_EVE.edf", { cause });
    const { wire, transfer } = encodeNight(toNightFailed(error));

    const back = decodeNight(structuredClone(wire, { transfer }));

    expect(back).toMatchObject({
      kind: "failed",
      reason: "read_failed",
      path: error.path,
      error: { message: error.message, stack: error.stack, cause: { message: cause.message } },
    });
  });
});

describe("encodeInspection", () => {
  it("round-trips a header through structured cloning, Temporal values included", () => {
    const [brp] = synthesizedNights([], 1).files.filter(({ path }) => path.endsWith("_BRP.edf"));
    const header = readHeader(brp?.bytes ?? new Uint8Array());

    const back = decodeInspection(
      structuredClone(encodeInspection({ kind: "inspected", header, sha256: "abc" })),
    );

    if (back.kind === "failed") {
      throw new Error("expected an inspected file");
    }

    expect(back.header?.header.start.equals(header.header.start)).toBe(true);
    expect(JSON.stringify(back)).toBe(JSON.stringify({ kind: "inspected", header, sha256: "abc" }));
  });

  it("round-trips a failed inspection's reason and the error's message", () => {
    const error = new ReadFailed("STR.edf", { cause: new Error("EACCES") });

    const back = decodeInspection(
      structuredClone(encodeInspection({ kind: "failed", reason: "read_failed", error })),
    );

    expect(back).toMatchObject({
      kind: "failed",
      reason: "read_failed",
      error: { message: error.message, cause: { message: "EACCES" } },
    });
  });
});
