import { describe, expect, it, vi } from "vitest";
import { EventSource, SessionSource } from "@airway/contract/derived/values";
import type { Session } from "@airway/derived/sessions";
import { readHeader } from "@airway/edf/header";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { ReadFailed } from "../../../src/cpap-folder.ts";
import { EdfFiles } from "../../../src/ingest/files/edf.ts";
import { EventScorer, toEvents, type FileAnnotations } from "../../../src/ingest/night/events.ts";
import {
  caseNight,
  editEve,
  eventScorer,
  folderCore,
  writeFolder,
} from "../../support/cpap-folder.ts";
import { testCore } from "../../support/core.ts";

const night = Temporal.PlainDate.from("2030-01-07");
const start = Temporal.Instant.from("2030-01-08T02:00:00Z");
const sessions: Session[] = [
  { session: 1, start, end: start.add({ hours: 4 }), source: SessionSource.Str },
];
const file = (
  path: string,
  offsetSeconds: number,
  annotations: { onset: number; duration: number; label: string }[],
): FileAnnotations => ({ path, start: start.add({ seconds: offsetSeconds }), annotations });

describe("toEvents", () => {
  it("ignores case when mapping labels to event types, drops Recording starts, and turns an unknown label into an event of type other that keeps the label's text", () => {
    const placed = toEvents(
      night,
      [
        file("a_EVE.edf", 0, [
          { onset: 0, duration: 0, label: "Recording starts" },
          { onset: 100, duration: 20, label: "OBSTRUCTIVE APNEA" },
          { onset: 200, duration: 15, label: "central apnea" },
          { onset: 300, duration: 12, label: "Apnea" },
          { onset: 400, duration: 0, label: "Hypopnea" },
          { onset: 500, duration: 0, label: "Arousal" },
          { onset: 600, duration: 0, label: "Snore" },
        ]),
      ],
      sessions,
    );

    expect(placed.events.map(({ type, label }) => [type, label])).toEqual([
      ["obstructive_apnea", "OBSTRUCTIVE APNEA"],
      ["central_apnea", "central apnea"],
      ["unclassified_apnea", "Apnea"],
      ["hypopnea", "Hypopnea"],
      ["arousal", "Arousal"],
      ["other", "Snore"],
    ]);
    expect(placed.unknownLabels).toEqual([{ label: "Snore", path: "a_EVE.edf", count: 1 }]);
  });

  it("starts an event with a duration at its onset minus that duration, and starts an event with a duration of 0 at its onset", () => {
    const placed = toEvents(
      night,
      [
        file("a_EVE.edf", 30, [
          { onset: 100, duration: 20, label: "Obstructive Apnea" },
          { onset: 200, duration: 0, label: "Hypopnea" },
        ]),
      ],
      sessions,
    );

    expect(placed.events.map(({ ts, duration }) => [ts, duration])).toEqual([
      [start.add({ seconds: 110 }), 20],
      [start.add({ seconds: 230 }), null],
    ]);
  });

  it("merges the events from the night's EVE files in time order and places each event in its session", () => {
    const placed = toEvents(
      night,
      [
        file("b_EVE.edf", 3600, [{ onset: 10, duration: 0, label: "Hypopnea" }]),
        file("a_EVE.edf", 0, [
          { onset: 10, duration: 0, label: "Hypopnea" },
          // This event starts five hours in, an hour after the only session ends.
          { onset: 18_000, duration: 0, label: "Hypopnea" },
        ]),
      ],
      sessions,
    );

    expect(
      placed.events.map(({ ts, session, outside_mask_on }) => [ts, session, outside_mask_on]),
    ).toEqual([
      [start.add({ seconds: 10 }), 1, false],
      [start.add({ seconds: 3610 }), 1, false],
      [start.add({ seconds: 18_000 }), 1, true],
    ]);
    expect(
      placed.events.every(
        ({ night: date, source }) => date.equals(night) && source === EventSource.Resmed,
      ),
    ).toBe(true);
  });
});

describe("EventScorer.score", () => {
  it("reads all three EVE files and builds the event rows and night row that the synthetic case expects", async () => {
    const { input, files, rows } = caseNight(EdgeCaseName.SplitFiles);
    const core = folderCore(await writeFolder(files));

    expect(input.files).toHaveLength(3);

    const scored = await eventScorer(core).score(input);
    const expected = rows.nights.find(({ night: n }) => n.equals(input.night));

    expect(scored.events).toEqual(rows.events.filter((row) => row.night.equals(input.night)));
    expect({
      ...scored.row,
      possibly_corrupted: expected?.possibly_corrupted,
      arrived_at: expected?.arrived_at,
    }).toEqual(expected);
    expect(scored.ahi.outcome).toBe("match");
  });

  it("scores a night with a header-only EVE file the same as the night without that file", async () => {
    const { input, files } = caseNight(EdgeCaseName.SplitFiles);
    const wholeCore = folderCore(await writeFolder(files));
    const whole = await eventScorer(wholeCore).score(input);
    const counts = await Promise.all(
      input.files.map(
        async (file) =>
          (await eventScorer(wholeCore).score({ ...input, files: [file] })).events.length,
      ),
    );
    // Picks an EVE file with events, so emptying it removes events from the night.
    const target = input.files[counts.findIndex((count) => count > 0)];
    const rest = input.files.filter((file) => file !== target);
    // An empty EVE file on the card is only a header, and the record count at byte 236 is -1.
    const headerOnly = (bytes: Uint8Array): Uint8Array => {
      const copy = bytes.slice(0, readHeader(bytes).header.headerBytes);

      copy.set(new TextEncoder().encode("-1".padEnd(8)), 236);

      return copy;
    };

    const emptied = files.map((f) =>
      f.path === target?.path ? { ...f, bytes: headerOnly(f.bytes) } : f,
    );
    const edf = readHeader(emptied.find((f) => f.path === target?.path)?.bytes ?? new Uint8Array());
    const core = folderCore(await writeFolder(emptied));
    const eveFiles = target === undefined ? rest : [{ ...target, edf }, ...rest];
    const scored = await eventScorer(core).score({ ...input, files: eveFiles });
    const withoutIt = await eventScorer(core).score({ ...input, files: rest });

    expect(edf.size.verdict).toBe("skip");
    expect(scored.events).toEqual(withoutIt.events);
    expect(scored.events.length).toBeLessThan(whole.events.length);
  });

  it("fails the night when an EVE file's annotations don't parse", async () => {
    const { input, files } = caseNight(EdgeCaseName.SplitFiles);
    // Replaces the leading "+" of the first time-stamped annotation list with "x". An onset must start with "+" or "-".
    const corrupt = (bytes: Uint8Array): Uint8Array => {
      const copy = bytes.slice();
      const { headerBytes } = readHeader(bytes).header;

      copy[copy.indexOf(0x2b, headerBytes)] = 0x78;

      return copy;
    };

    const core = folderCore(await writeFolder(editEve(files, corrupt)));

    await expect(eventScorer(core).score(input)).rejects.toMatchObject({
      kind: "bad_annotation",
      path: input.files[0]?.path,
    });
  });

  it("waits for every EVE file, then throws the error of the first file in the list, even when another file fails before it", async () => {
    const { input } = caseNight(EdgeCaseName.SplitFiles);
    const paths = input.files.map(({ path }) => path);
    const failed: string[] = [];
    const { config, logger, folder } = testCore();
    const edf = new EdfFiles(folder, logger);
    // The files fail in reverse order.
    vi.spyOn(edf, "read").mockImplementation(async (path) => {
      await new Promise((resolve) => setTimeout(resolve, 20 * (3 - paths.indexOf(path))));

      failed.push(path);

      throw new ReadFailed(path, { cause: new Error("synthetic failure") });
    });

    await expect(new EventScorer(config, edf, logger).score(input)).rejects.toMatchObject({
      path: paths[0],
    });
    expect(failed).toEqual(paths.toReversed());
  });
});
