import { getWinterOffset } from "@airway/contract/clock";
import { EventType } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import {
  generateRandomNight,
  UNDAMAGED_FILES,
  getEvening,
  buildNightFromLayout,
  type Interval,
  type MachineEvent,
  type MaskPeriod,
  type Random,
  type SegmentFiles,
  type SyntheticNight,
} from "./model.ts";
import type { Breathing } from "./patients.ts";

/** Contains the inputs that an edge case builds its nights from. */
type EdgeCaseContext = {
  /** Each case has its own generator, so adding a case leaves the other cases' nights unchanged. */
  random: Random;
  breathing: Breathing;
  /** Sets the case's first night. Its other nights follow on later dates. */
  first: Temporal.PlainDate;
  zone: string;
};

type EdgeCaseNights = { nights: SyntheticNight[] };

/** Reports that a caller asked for a DST case in a zone that doesn't observe DST. */
export class EdgeCaseError extends Error {
  override readonly name = "EdgeCaseError";
  readonly kind = "no_dst_transition";

  constructor(
    readonly caseName: EdgeCaseName,
    readonly zone: string,
  ) {
    super(`can't build the ${caseName} case, because ${zone} doesn't observe daylight saving time`);
  }
}

type EdgeCase = (context: EdgeCaseContext) => EdgeCaseNights;

type Layout = { periods: MaskPeriod[]; segmentTimes: Interval[] };

// Lays out mask-on periods made of BRP files:
// - `files[i]` lists the lengths of period i's files, in minutes.
// - `fileGap` is the gap between files within a period, in seconds.
// - `breaks[i]` is the break after period i, in seconds.
function layPeriods(
  start: Temporal.Instant,
  files: readonly (readonly number[])[],
  breaks: readonly number[],
  fileGap: number,
): Layout {
  const layout: Layout = { periods: [], segmentTimes: [] };
  let cursor = start;

  files.forEach((minutes, i) => {
    const on = cursor;

    minutes.forEach((length, j) => {
      const end = cursor.add({ minutes: length });

      layout.segmentTimes.push({ start: cursor, end });
      cursor = j < minutes.length - 1 ? end.add({ seconds: fileGap }) : end;
    });
    layout.periods.push({ on, off: cursor });
    cursor = cursor.add({ seconds: breaks[i] ?? 0 });
  });

  return layout;
}

const createHypopnea = (at: Temporal.Instant): MachineEvent => ({
  at,
  duration: 15,
  type: EventType.Hypopnea,
});
const createSingleNight = (night: SyntheticNight): EdgeCaseNights => ({ nights: [night] });
// Returns 21:00 on the night's date in the home time zone.
const getNineOClock = (night: Temporal.PlainDate, zone: string): Temporal.Instant =>
  getEvening(night, zone).toInstant().add({ hours: 1 });

// Builds 13 mask-on periods:
// - Periods 1 to 10 fill STR.edf's slots, and periods 11 to 13 come after them.
// - Period 5 starts 40 s after period 4, so its file is within 60 s of both slots.
// - Period 11's two files are 90 s apart, the longest gap that joins files into one period.
// - Period 13 starts 91 s after period 12, the shortest gap that splits periods.
// - A hypopnea 45 s before a period falls inside `assignEvents`'s 60 s slack.
// - A hypopnea 120 s after a period falls outside the slack.
// The case adds each hypopnea only where the break on that side is at least 5 minutes.
function buildManyPeriods({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  const files = [...Array.from({ length: 10 }, () => [30]), [30, 30], [20], [20]];
  const breaks = [300, 300, 300, 40, 300, 300, 300, 300, 300, 300, 300, 91];
  const layout = layPeriods(getNineOClock(first, zone), files, breaks, 90);
  const isRoomy = (seconds: number | undefined): boolean => seconds === undefined || seconds >= 300;
  const extraEvents = layout.periods.flatMap(({ on, off }, i) => [
    ...(i > 0 && isRoomy(breaks[i - 1]) ? [createHypopnea(on.subtract({ seconds: 45 }))] : []),
    ...(isRoomy(breaks[i]) ? [createHypopnea(off.add({ seconds: 120 }))] : []),
  ]);

  return createSingleNight(
    buildNightFromLayout(random, breathing, first, {
      ...layout,
      randomEvents: true,
      extraEvents,
      disconnections: [],
    }),
  );
}

// The first period starts at 11:55 on the device clock, before the night's noon, so STR.edf's
// slot 0 has a mask-off but no mask-on. Ingest starts that session at noon.
function buildNoonEdge({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  const early = first.toZonedDateTime({
    timeZone: getWinterOffset(zone, first.year),
    plainTime: "11:55",
  });
  const morning = layPeriods(early.toInstant(), [[45]], [], 90);
  const night = layPeriods(getNineOClock(first, zone), [[240]], [], 90);

  return createSingleNight(
    buildNightFromLayout(random, breathing, first, {
      periods: [...morning.periods, ...night.periods],
      segmentTimes: [...morning.segmentTimes, ...night.segmentTimes],
      randomEvents: true,
      extraEvents: [],
      disconnections: [],
    }),
  );
}

// Puts a 30 s mask-on period, which is too short for a BRP file, between two longer periods.
// STR.edf records its mask-on and mask-off in the same minute, so ingest drops the 30 s period.
function buildSubMinutePeriod({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  const start = getNineOClock(first, zone);
  const before = layPeriods(start, [[120]], [], 90);
  const blipOn = start.add({ minutes: 130, seconds: 10 });
  const after = layPeriods(start.add({ minutes: 140 }), [[180]], [], 90);

  return createSingleNight(
    buildNightFromLayout(random, breathing, first, {
      periods: [
        ...before.periods,
        { on: blipOn, off: blipOn.add({ seconds: 30 }) },
        ...after.periods,
      ],
      segmentTimes: [...before.segmentTimes, ...after.segmentTimes],
      randomEvents: true,
      extraEvents: [],
      disconnections: [],
    }),
  );
}

// Builds six hours of use that only STR.edf records. The night's segment list is empty, so
// `buildCpapData` skips its DATALOG folder.
function buildFolderlessDay({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  const { periods } = layPeriods(getNineOClock(first, zone), [[360]], [], 90);

  return createSingleNight(
    buildNightFromLayout(random, breathing, first, {
      periods,
      segmentTimes: [],
      randomEvents: false,
      extraEvents: [],
      disconnections: [],
    }),
  );
}

// Builds two nights with two unused days between them. STR.edf stores -1 for an unused day.
function buildUnusedDays({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  return {
    nights: [0, 3].map((days) =>
      generateRandomNight(random, breathing, getEvening(first.add({ days }), zone)),
    ),
  };
}

// Builds two nights and raises the second night's maximum pressure by 1 cmH2O.
function buildSettingsChange({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  const before = generateRandomNight(random, breathing, getEvening(first, zone));
  const after = generateRandomNight(random, breathing, getEvening(first.add({ days: 1 }), zone));
  const raised = { ...after.str, "S.AS.MaxPress": breathing.pressure.max + 1 };

  return { nights: [before, { ...after, str: raised }] };
}

// 18 hypopneas in 400 minutes make an AHI of exactly 2.7.
function buildAhiRounding({ random, breathing, first, zone }: EdgeCaseContext): EdgeCaseNights {
  const layout = layPeriods(getNineOClock(first, zone), [[400]], [], 90);
  const start = layout.segmentTimes[0]?.start ?? getNineOClock(first, zone);
  const extraEvents = Array.from({ length: 18 }, (_, i) =>
    createHypopnea(start.add({ minutes: 10 + 20 * i })),
  );

  return createSingleNight(
    buildNightFromLayout(random, breathing, first, {
      ...layout,
      randomEvents: false,
      extraEvents,
      disconnections: [],
    }),
  );
}

// Builds one period of BRP files, 30 s apart. `files[i]` sets how segment i's files are written.
function buildFilesNight(
  { random, breathing, first, zone }: EdgeCaseContext,
  minutes: readonly number[],
  files: readonly SegmentFiles[],
): SyntheticNight {
  const night = buildNightFromLayout(random, breathing, first, {
    ...layPeriods(getNineOClock(first, zone), [minutes], [], 30),
    randomEvents: true,
    extraEvents: [],
    disconnections: [],
  });

  return {
    ...night,
    segments: night.segments.map((segment, i) => ({
      ...segment,
      ...(files[i] ?? UNDAMAGED_FILES),
    })),
  };
}

// Builds a night with damaged files beside whole ones: a 2-minute stretch whose BRP, PLD, and SAD
// are header only; a truncated BRP; a BRP with a -1 record count; and BRP, PLD, and SAD files that
// contain one more record than they declare. Ingest skips the header-only files, rejects the
// truncated one, and reads the rest.
function buildDamagedFiles(context: EdgeCaseContext): EdgeCaseNights {
  return createSingleNight(
    buildFilesNight(
      context,
      [30, 2, 30, 30, 30, 30],
      [
        UNDAMAGED_FILES,
        {
          brp: "empty",
          pldFiles: { files: "one", damage: "empty" },
          sad: "empty",
        },
        { ...UNDAMAGED_FILES, brp: "truncated" },
        { ...UNDAMAGED_FILES, brp: "unknown_length" },
        {
          brp: "undercounted",
          pldFiles: { files: "one", damage: "undercounted" },
          sad: "undercounted",
        },
      ],
    ),
  );
}

// Builds a night with a BRP that has no PLD, a PLD split into two files halfway through its BRP,
// and three EVE files, the last one without a CSL.
function buildSplitFiles(context: EdgeCaseContext): EdgeCaseNights {
  const night = buildFilesNight(
    context,
    [30, 60, 60, 30],
    [
      UNDAMAGED_FILES,
      { ...UNDAMAGED_FILES, pldFiles: { files: "none" } },
      { ...UNDAMAGED_FILES, pldFiles: { files: "split", atRecord: 30 } },
    ],
  );
  const getStartBefore = (i: number): Temporal.Instant =>
    (night.segments[i]?.start ?? getNineOClock(context.first, context.zone)).subtract({
      seconds: 10,
    });

  return createSingleNight({
    ...night,
    eventFiles: [
      ...night.eventFiles,
      { start: getStartBefore(2), withCsl: true },
      { start: getStartBefore(3), withCsl: false },
    ],
  });
}

// Builds a night with two mask-on periods and four disconnections. The first period has two files
// 30 s apart. The disconnections are:
// - Disconnection 1 lasts 60 s and contains a whole apnea.
// - Disconnection 2 covers the first 10 s of a 30 s apnea.
// - Disconnection 3 runs through the gap between the first period's files, and contains an apnea that
//   also spans the gap.
// - Disconnection 4 runs from the end of the first period to the start of the second.
// The night also has a two-minute apnea with the hose on and 8 hypopneas. The 4 apneas and 8
// hypopneas are 12 events in 360 minutes, so the machine's AHI is exactly 2.0.
function buildDisconnectedHose({
  random,
  breathing,
  first,
  zone,
}: EdgeCaseContext): EdgeCaseNights {
  const start = getNineOClock(first, zone);
  const layout = layPeriods(start, [[90, 90], [180]], [300], 30);
  const at = (minutes: number, seconds = 0): Temporal.Instant => start.add({ minutes, seconds });
  const createApnea = (from: Temporal.Instant, duration: number): MachineEvent => ({
    at: from,
    duration,
    type: EventType.UnclassifiedApnea,
  });

  return createSingleNight(
    buildNightFromLayout(random, breathing, first, {
      ...layout,
      randomEvents: false,
      extraEvents: [
        createApnea(at(30, 20), 20),
        createApnea(at(60), 30),
        createApnea(at(89, 50), 50),
        createApnea(at(120), 120),
        ...Array.from({ length: 8 }, (_, i) => createHypopnea(at(200 + 15 * i))),
      ],
      disconnections: [
        { start: at(30), end: at(31) },
        { start: at(60), end: at(60, 10) },
        { start: at(89, 40), end: at(90, 50) },
        { start: at(180, 10), end: at(185, 50) },
      ],
    }),
  );
}

// Returns the date before the zone's first `direction` transition after `first`, or undefined
// when the zone has no such transition.
function buildTransitionNight(
  first: Temporal.PlainDate,
  zone: string,
  direction: EdgeCaseName.FallBack | EdgeCaseName.SpringForward,
): Temporal.PlainDate | undefined {
  let at: Temporal.ZonedDateTime | null = first.toZonedDateTime({ timeZone: zone });

  // A zone changes its clocks at most twice a year, so the next four transitions include both
  // directions.
  for (let i = 0; i < 4 && at !== null; i += 1) {
    at = at.getTimeZoneTransition("next");

    if (at !== null) {
      const fallsBack = at.offsetNanoseconds < at.subtract({ nanoseconds: 1 }).offsetNanoseconds;

      if (fallsBack === (direction === EdgeCaseName.FallBack)) {
        return at.toPlainDate().subtract({ days: 1 });
      }
    }
  }

  return undefined;
}

// Builds a night from 21:00 to about 05:00 that crosses the zone's next fall-back or
// spring-forward. A fall-back night has 01:00 twice, and a spring-forward night skips 02:00.
const createDstCase =
  (name: EdgeCaseName.FallBack | EdgeCaseName.SpringForward): EdgeCase =>
  ({ random, breathing, first, zone }) => {
    const night = buildTransitionNight(first, zone, name);

    if (night === undefined) {
      throw new EdgeCaseError(name, zone);
    }

    return createSingleNight(
      buildNightFromLayout(random, breathing, night, {
        ...layPeriods(getNineOClock(night, zone), [[120, 120, 120, 120]], [], 60),
        randomEvents: true,
        extraEvents: [],
        disconnections: [],
      }),
    );
  };

/** Defines every edge case's name. `'all'` builds the cases in this order, leaving out the DST cases. */
export enum EdgeCaseName {
  ManyPeriods = "many-periods",
  NoonEdge = "noon-edge",
  SubMinutePeriod = "sub-minute-period",
  FolderlessDay = "folderless-day",
  UnusedDays = "unused-days",
  SettingsChange = "settings-change",
  AhiRounding = "ahi-rounding",
  DamagedFiles = "damaged-files",
  SplitFiles = "split-files",
  DisconnectedHose = "disconnected-hose",
  FallBack = "fall-back",
  SpringForward = "spring-forward",
}

// `'all'` skips the DST cases, so a caller has to name them. Their dates depend on the zone, and
// a zone without DST can't build them.
const DST_CASES: ReadonlySet<EdgeCaseName> = new Set([
  EdgeCaseName.FallBack,
  EdgeCaseName.SpringForward,
]);

export const EDGE_CASES: Readonly<Record<EdgeCaseName, EdgeCase>> = {
  [EdgeCaseName.ManyPeriods]: buildManyPeriods,
  [EdgeCaseName.NoonEdge]: buildNoonEdge,
  [EdgeCaseName.SubMinutePeriod]: buildSubMinutePeriod,
  [EdgeCaseName.FolderlessDay]: buildFolderlessDay,
  [EdgeCaseName.UnusedDays]: buildUnusedDays,
  [EdgeCaseName.SettingsChange]: buildSettingsChange,
  [EdgeCaseName.AhiRounding]: buildAhiRounding,
  [EdgeCaseName.DamagedFiles]: buildDamagedFiles,
  [EdgeCaseName.SplitFiles]: buildSplitFiles,
  [EdgeCaseName.DisconnectedHose]: buildDisconnectedHose,
  [EdgeCaseName.FallBack]: createDstCase(EdgeCaseName.FallBack),
  [EdgeCaseName.SpringForward]: createDstCase(EdgeCaseName.SpringForward),
};

/**
 * Returns the cases that `cases` selects, in the order that `EdgeCaseName` declares them. `'all'`
 * leaves out the DST cases.
 */
export const listEdgeCaseNames = (cases: "all" | readonly EdgeCaseName[]): EdgeCaseName[] =>
  valuesOf(EdgeCaseName).filter((name) =>
    cases === "all" ? !DST_CASES.has(name) : cases.includes(name),
  );
