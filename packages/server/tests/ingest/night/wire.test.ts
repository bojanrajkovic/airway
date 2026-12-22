import { err } from "neverthrow";
import { describe, expect, it } from "vitest";
import { transformer } from "@airway/contract/transformer";
import type { NightResult } from "../../../src/ingest/night/night.ts";
import {
  decodeNight,
  decodeTask,
  encodeNight,
  encodeTask,
} from "../../../src/ingest/night/wire.ts";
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

    const result = await computationFor(folderCore(await writeFolder(synthetic.files))).compute(
      task,
    );
    const expected = asText(result._unsafeUnwrap());
    const { wire, transfer } = encodeNight(result);

    expect(transfer.length).toBeGreaterThan(0);

    const back = decodeNight(structuredClone(wire, { transfer }))._unsafeUnwrap();

    expect(back.night).toBeInstanceOf(Temporal.PlainDate);
    expect(back.scored.events[0]?.ts).toBeInstanceOf(Temporal.Instant);
    expect(asText(back)).toBe(expected);
  });

  it("round-trips an error with its cause's message and stack", () => {
    const cause = new Error("ENOENT: no such file or directory");
    const error = { kind: "read_failed", path: "DATALOG/20300101/a_EVE.edf", cause } as const;
    const { wire, transfer } = encodeNight(err(error));

    const back = decodeNight(structuredClone(wire, { transfer }))._unsafeUnwrapErr();

    expect(back).toMatchObject({ kind: "read_failed", path: error.path });
    expect(back.kind === "read_failed" && back.cause).toMatchObject({
      message: cause.message,
      stack: cause.stack,
    });
  });
});

describe("encodeTask", () => {
  it("round-trips a task through structured cloning, Temporal values included", () => {
    const [task] = nightTasks(synthesizedNights([], 1));

    if (task === undefined) {
      throw new Error("expected a night");
    }

    const back = decodeTask(structuredClone(encodeTask(task)));

    expect(back.night.equals(task.night)).toBe(true);
    expect(back.files[0]?.edf.header.start).toBeInstanceOf(Temporal.PlainDateTime);
    expect(back.files[0]?.ctime.equals(task.files[0]?.ctime ?? "")).toBe(true);
    expect(transformer.stringify(back)).toBe(transformer.stringify(task));
  });
});
