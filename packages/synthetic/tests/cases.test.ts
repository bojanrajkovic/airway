import { describe, expect, it } from "vitest";
import { FileKind } from "@airway/contract/derived/values";
import { readHeader } from "@airway/edf/header";
import { EdgeCaseError, EdgeCaseName, listEdgeCaseNames } from "../src/cases.ts";
import { Patient } from "../src/patients.ts";
import { annotationsOf } from "./edf.ts";
import { getMaskSlots, buildNightFiles, type NightFile } from "../src/files.ts";
import { generateSyntheticNights, type SyntheticNight } from "../src/model.ts";
import { renderBrp } from "../src/signals.ts";
import { synthesize } from "../src/synthesize.ts";

const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");

function edgeCase(name: EdgeCaseName, zone = "America/Chicago") {
  const model = generateSyntheticNights({ seed: 7, nights: 0, cases: [name], zone });
  const [night] = model.nights;

  if (night === undefined) {
    throw new Error(`${name} built no nights`);
  }

  const synthesized = synthesize(model.nights, model.zone, {
    patient: Patient.Child,
    arrivedAt,
  });

  return { ...model, ...synthesized, night };
}

const slots = (night: SyntheticNight) => getMaskSlots(night, "America/Chicago");

describe("edge cases", () => {
  it("leave the base nights unchanged", () => {
    const base = generateSyntheticNights({ seed: 7, nights: 3 });
    const withCases = generateSyntheticNights({ seed: 7, nights: 3, cases: "all" });

    expect(withCases.nights.slice(0, 3)).toEqual(base.nights);
    expect(withCases.nights.length).toBeGreaterThan(3);
  });

  it("follow the base nights in date order, each case starting the day after the last", () => {
    const { nights } = generateSyntheticNights({ seed: 7, nights: 2, cases: "all" });
    const gaps = nights.slice(1).map((night, i) => nights[i]?.night.until(night.night).days);

    // Only unused-days leaves a gap: its two nights are 3 days apart.
    expect(gaps.filter((days) => days !== 1)).toEqual([3]);
  });

  describe("many-periods", () => {
    const { night, rows } = edgeCase(EdgeCaseName.ManyPeriods);

    it("has 10 slot sessions and 3 derived sessions, and the total matches MaskEvents", () => {
      expect(night.periods).toHaveLength(13);
      expect(rows.sessions.map(({ source }) => source)).toEqual([
        ...Array.from({ length: 10 }, () => "str"),
        "derived",
        "derived",
        "derived",
      ]);
      expect(rows.nights[0]?.session_count_approximate).toBe(false);
    });

    it("joins files 90 s apart and splits periods 91 s apart", () => {
      const sessionOf = rows.segments.map(({ session }) => session);

      // Segments 11 and 12 are period 11's two files; 13 and 14 are periods 12 and 13.
      expect(sessionOf.slice(10)).toEqual([11, 11, 12, 13]);
    });

    it("puts a file within 60 s of two slots in the slot that the file overlaps most", () => {
      expect(rows.segments[4]?.session).toBe(5);
    });

    it("keeps events 45 s before a period inside the period, and marks events 120 s after a period as outside", () => {
      const outside = rows.events.filter((event) => event.outside_mask_on);

      expect(outside).toHaveLength(11);
      for (const event of outside) {
        expect(event.type).toBe("hypopnea");
      }
    });
  });

  describe("noon-edge", () => {
    const { night, rows } = edgeCase(EdgeCaseName.NoonEdge);

    it("leaves slot 0 without a mask-on", () => {
      expect(slots(night).maskOn[0]).toBeNaN();
      expect(slots(night).maskOff[0]).toBe(40);
    });

    it("starts the first session at noon on the device clock", () => {
      expect(rows.sessions[0]?.ts).toEqual(
        Temporal.Instant.from(`${night.night.toString()}T12:00:00-06:00`),
      );
      expect(rows.segments[0]?.session).toBe(1);
    });
  });

  describe("sub-minute-period", () => {
    const { night, rows } = edgeCase(EdgeCaseName.SubMinutePeriod);

    it("records the pair's mask-on and mask-off in the same minute, with no BRP file", () => {
      const { maskOn, maskOff } = slots(night);

      expect(maskOn[1]).toBe(maskOff[1]);
      expect(night.segments).toHaveLength(2);
    });

    it("skips the pair when making sessions, so the session count is one short of MaskEvents", () => {
      expect(rows.sessions).toHaveLength(2);
      expect(rows.nights[0]?.expected_sessions).toBe(3);
      expect(rows.nights[0]?.session_count_approximate).toBe(true);
    });
  });

  describe("folderless-day", () => {
    const { night, files, rows } = edgeCase(EdgeCaseName.FolderlessDay);

    it("records the day's usage in STR.edf, with no DATALOG folder", () => {
      expect(files.some((file) => file.path.startsWith("DATALOG/"))).toBe(false);
      expect(rows.nights).toMatchObject([
        {
          night: night.night,
          sessions: 1,
          longest_stretch: 360,
          hypopneas: null,
          arrived_at: null,
        },
      ]);
      expect(rows.daily_usage).toEqual([{ day: night.night, usage: 360 }]);
    });
  });

  describe("unused-days", () => {
    const { nights, rows } = edgeCase(EdgeCaseName.UnusedDays);

    it("leaves two days between its nights unused", () => {
      expect(rows.daily_usage.map(({ usage }) => usage > 0)).toEqual([true, false, false, true]);
      expect(nights.map(({ night }) => night)).toEqual(
        rows.daily_usage.filter(({ usage }) => usage > 0).map(({ day }) => day),
      );
    });
  });

  describe("settings-change", () => {
    const { nights, rows } = edgeCase(EdgeCaseName.SettingsChange);

    it("changes one setting on its second night", () => {
      expect(rows.settings_changes).toEqual([
        {
          night: nights[1]?.night,
          setting: "max_pressure",
          old_value: nights[0]?.str["S.AS.MaxPress"],
          new_value: nights[1]?.str["S.AS.MaxPress"],
        },
      ]);
    });
  });

  describe("ahi-rounding", () => {
    const { rows } = edgeCase(EdgeCaseName.AhiRounding);

    it("has an AHI of 2.7 that airway's integer count matches", () => {
      // Floating point puts 18 / 400 * 60 just under 2.7, so ingest counts in integers.
      expect((18 / 400) * 60).toBeLessThan(2.7);
      expect(rows.events).toHaveLength(18);
      expect(rows.nights[0]?.signals["ahi"]).toBe(2.7);
      expect(rows.nights[0]?.ahi_check).toBe("match");
    });
  });

  describe("damaged-files", () => {
    const { night, zone, rows } = edgeCase(EdgeCaseName.DamagedFiles);
    const written = buildNightFiles(night, zone);
    const verdicts = (kind: NightFile["kind"]): string[] =>
      written
        .filter((file) => file.kind === kind)
        .map((file) => {
          const { size } = readHeader(file.bytes);

          return `${size.verdict} ${size.verdict === "reject" ? size.reason : size.header}`;
        });

    it("writes each damaged file at the size that its header declares", () => {
      expect(verdicts("brp")).toEqual([
        "read matches",
        "skip unknown_length",
        "reject truncated",
        "read unknown_length",
        "read undercounted",
        "read matches",
      ]);
      expect(verdicts("pld")[1]).toBe("skip unknown_length");
      expect(verdicts("sad")[1]).toBe("skip unknown_length");
      expect(verdicts("pld")[4]).toBe("read undercounted");
      expect(verdicts("sad")[4]).toBe("read undercounted");
    });

    it("keeps segments only for the BRP files that ingest reads", () => {
      expect(rows.segments.map(({ ts }) => ts)).toEqual(
        [0, 3, 4, 5].map((i) => night.segments[i]?.start),
      );
    });

    it("lists every file but the rejected one", () => {
      const brps = rows.files.filter(({ kind }) => kind === FileKind.Brp);

      expect(brps).toHaveLength(5);
      expect(rows.files.filter(({ kind }) => kind === FileKind.Pld)).toHaveLength(6);
    });

    it("flags the night as possibly corrupted, because ingest rejects the truncated BRP", () => {
      expect(rows.nights.map(({ possibly_corrupted }) => possibly_corrupted)).toEqual([true]);
    });

    it("marks as unchecked the BRP and PLD files that ingest doesn't read, and marks the rest as matching", () => {
      const checks = (kind: FileKind): string[] =>
        rows.files
          .filter((file) => file.kind === kind)
          .map(({ checksum, bad_records }) => `${checksum} ${String(bad_records)}`);

      expect(checks(FileKind.Brp)).toEqual([
        "match 0",
        "unchecked null",
        "match 0",
        "match 0",
        "match 0",
      ]);
      // The third PLD file covers the rejected BRP's time, so its segment is null and ingest doesn't
      // read it.
      expect(checks(FileKind.Pld)).toEqual([
        "match 0",
        "unchecked null",
        "unchecked null",
        "match 0",
        "match 0",
        "match 0",
      ]);
      expect(checks(FileKind.Eve)).toEqual(["match 0"]);
    });
  });

  describe("split-files", () => {
    const { night, zone, rows } = edgeCase(EdgeCaseName.SplitFiles);
    const written = buildNightFiles(night, zone);

    const pldsOf = (segment: number): string[] =>
      rows.files
        .filter((file) => file.kind === FileKind.Pld && file.segment === segment)
        .map(({ path }) => path);

    it("makes a segment without samples for a BRP that has no PLD", () => {
      expect(pldsOf(2)).toEqual([]);
      expect(rows.samples.filter(({ segment }) => segment === 2)).toHaveLength(0);
    });

    it("splits a PLD into two files while its BRP continues, and keeps every sample", () => {
      const split = written.filter((file) => file.kind === "pld" && file.segment === 2);
      const samples = rows.samples.filter(({ segment }) => segment === 3);

      expect(split).toHaveLength(2);
      expect(pldsOf(3)).toHaveLength(2);
      expect(samples).toHaveLength(1800);
      expect(samples.at(-1)?.ts).toEqual(samples[0]?.ts.add({ seconds: 2 * 1799 }));
    });

    it("writes three EVE files and two CSL files", () => {
      expect(written.filter((file) => file.kind === "eve")).toHaveLength(3);
      expect(written.filter((file) => file.kind === "csl")).toHaveLength(2);
    });

    it("writes each event to one EVE annotation and one events row", () => {
      const annotations = written
        .filter((file) => file.kind === "eve")
        .flatMap((file) => annotationsOf(file.bytes).slice(1));

      expect(annotations).toHaveLength(night.events.length);
      expect(rows.events).toHaveLength(night.events.length);
    });
  });

  describe("disconnected-hose", () => {
    const { night, rows } = edgeCase(EdgeCaseName.DisconnectedHose);
    const isDisconnected = ({ signals }: (typeof rows.samples)[number]): boolean =>
      signals["leak"] === 2 && (signals["mask_pressure"] ?? 2) < 2;

    it("sets the machine's AHI to 2.0, which matches airway's count", () => {
      expect(rows.nights).toMatchObject([
        { signals: { ahi: 2, usage: 360 }, ahi_check: "match", sessions: 2 },
      ]);
    });

    it("sets leak to its limit and mask pressure to near 0 only while the hose is off", () => {
      // There's one sample every 2 s, and the hose is off for:
      // - 60 s in disconnection 1
      // - 10 s in disconnection 2
      // - 20 s on each side of the gap between files
      // - 20 s before the first mask-off
      // - 20 s after the second mask-on
      expect(rows.samples.filter(isDisconnected)).toHaveLength((60 + 10 + 20 + 20 + 20 + 20) / 2);
      expect(
        rows.samples.every((row) => isDisconnected(row) || (row.signals["leak"] ?? 2) < 2),
      ).toBe(true);
    });

    it("disconnects the hose on both sides of a gap between files and a break between sessions", () => {
      const samplesOf = (segment: number) => rows.samples.filter((row) => row.segment === segment);
      const edges = [samplesOf(1).at(-1), samplesOf(2)[0], samplesOf(2).at(-1), samplesOf(3)[0]];

      expect(edges.map((row) => row !== undefined && isDisconnected(row))).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect(edges.map((row) => row?.session)).toEqual([1, 1, 1, 2]);
    });

    it("excludes the two apneas with the hose off for at least half of their duration, and counts the other two", () => {
      const apneas = rows.events.filter(({ duration }) => duration !== null);

      expect(apneas.map(({ duration, excluded_by }) => [duration, excluded_by])).toEqual([
        [20, "hose_disconnected"],
        [30, null],
        [50, "hose_disconnected"],
        [120, null],
      ]);
    });

    it("has five disconnections, with one across the gap between files and one on each side of the break between sessions", () => {
      expect(
        rows.disconnections.map(({ session, ts, ended_at }) => [
          session,
          ts.until(ended_at).total("seconds"),
        ]),
      ).toEqual([
        [1, 60],
        [1, 10],
        [1, 70],
        [1, 20],
        [2, 20],
      ]);
    });

    it("adjusts the AHI from 2.0 to 1.6", () => {
      // The disconnections total 180 s. The machine rounds the first mask-off in STR.edf down to 180
      // minutes, so the last 20 s before the real mask-off are outside the session. airway subtracts
      // the other 160 s from the usage. The 10 events that still count, in 357.33 minutes of
      // adjusted usage, are 1.68 events per hour.
      const minutes = 160 / 60;

      expect(rows.nights).toMatchObject([{ adjusted_ahi: 1.6, adjusted_usage: 360 - minutes }]);
      expect(rows.adjustments).toEqual([
        { night: night.night, adjustment: "hose_disconnected", events: 2, minutes },
      ]);
    });

    it("stops the flow in the BRP file during a disconnection and during an apnea with the hose on, and drops the pressure only during the disconnection", () => {
      const readBrp = (segment: number, from: number, seconds: number) => {
        const brp = renderBrp(night.segments[segment] ?? expect.fail("expected a segment"), night);
        const cut = (values: Float64Array): Float64Array =>
          values.subarray(from * 25, (from + seconds) * 25);

        return { flow: cut(brp.flow), pressure: cut(brp.pressure) };
      };

      const disconnected = readBrp(0, 30 * 60, 60);
      // The second file starts 90 minutes and 30 s into the night, and the apnea starts at 120
      // minutes.
      const apnea = readBrp(1, 30 * 60 - 30, 120);
      const isStill = (value: number): boolean => Math.abs(value) < 0.01;

      expect(disconnected.flow.every(isStill)).toBe(true);
      expect(disconnected.pressure.every((value) => value < 2)).toBe(true);
      expect(apnea.flow.every(isStill)).toBe(true);
      expect(apnea.pressure.every((value) => value >= 4)).toBe(true);
    });
  });

  describe.each([
    [EdgeCaseName.FallBack, 25],
    [EdgeCaseName.SpringForward, 23],
  ] as const)("%s", (name, hours) => {
    it(`spans the zone's ${hours.toString()}-hour day`, () => {
      const { night } = edgeCase(name);
      const day = night.night.add({ days: 1 }).toZonedDateTime("America/Chicago");
      const transition = day.getTimeZoneTransition("next")?.toInstant();

      expect(day.hoursInDay).toBe(hours);
      expect(
        transition !== undefined &&
          Temporal.Instant.compare(night.periods[0]?.on ?? transition, transition) < 0 &&
          Temporal.Instant.compare(transition, night.periods.at(-1)?.off ?? transition) < 0,
      ).toBe(true);
    });

    it("throws in a zone without daylight saving time", () => {
      expect(() =>
        generateSyntheticNights({ seed: 7, nights: 0, cases: [name], zone: "UTC" }),
      ).toThrow(new EdgeCaseError(name, "UTC"));
    });

    it("is left out of 'all'", () => {
      expect(listEdgeCaseNames("all")).not.toContain(name);
    });
  });
});
