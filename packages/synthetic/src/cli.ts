// `pnpm synth` writes a synthetic CPAP data folder that `pnpm dev` can import.
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { pluralize } from "@airway/contract/pluralize";
import { EdgeCaseError, EdgeCaseName } from "./cases.ts";
import { buildCpapData } from "./cpap-data.ts";
import { generateSyntheticNights, type Synthetic, type SyntheticOptions } from "./model.ts";
import { Patient } from "./patients.ts";

const USAGE =
  "Usage: pnpm synth --out <dir> [--seed 1] [--nights 10] [--patient child|adult]\n" +
  "  [--cases all|none|<name>,<name>...] [--time-zone America/Chicago]";

function fail(message: string): never {
  process.stderr.write(`${message}\n${USAGE}\n`);
  process.exit(2);
}

const parseWholeNumber = (flag: string, text: string, min: number): number => {
  const value = Number(text);

  return Number.isInteger(value) && value >= min
    ? value
    : fail(`--${flag} must be a whole number, ${min.toString()} or more.`);
};

const isPatient = (text: string): text is Patient => isOneOf(valuesOf(Patient), text);

const isCase = (text: string): text is EdgeCaseName => isOneOf(valuesOf(EdgeCaseName), text);

function parseCases(text: string): "all" | EdgeCaseName[] {
  if (text === "all" || text === "none") {
    return text === "all" ? "all" : [];
  }

  const names = text.split(",");
  const unknown = names.filter((name) => !isCase(name));

  return unknown.length === 0
    ? names.filter(isCase)
    : fail(
        `These --cases names are unknown: ${unknown.join(", ")}. The known names are ${valuesOf(EdgeCaseName).join(", ")}.`,
      );
}

function parseTimeZone(text: string): string {
  try {
    return Temporal.Now.zonedDateTimeISO(text).timeZoneId;
  } catch {
    return fail(`--time-zone ${text} isn't a time zone that Temporal recognizes.`);
  }
}

// Treats a missing folder as empty.
async function isEmpty(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length === 0;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return true;
    }

    throw error;
  }
}

function build(options: SyntheticOptions): Synthetic {
  try {
    return generateSyntheticNights(options);
  } catch (error) {
    if (error instanceof EdgeCaseError) {
      return fail(
        `Couldn't build the ${error.caseName} nights, because ${error.zone} doesn't observe daylight saving time.`,
      );
    }

    throw error;
  }
}

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    seed: { type: "string", default: "1" },
    nights: { type: "string", default: "10" },
    patient: { type: "string", default: "child" },
    cases: { type: "string", default: "all" },
    "time-zone": { type: "string", default: "America/Chicago" },
  },
});

const out = values.out ?? fail("--out is required.");
const patient = isPatient(values.patient)
  ? values.patient
  : fail("--patient must be child or adult.");
const { nights, zone } = build({
  seed: parseWholeNumber("seed", values.seed, 0),
  nights: parseWholeNumber("nights", values.nights, 1),
  patient,
  cases: parseCases(values.cases),
  zone: parseTimeZone(values["time-zone"]),
});

const dir = resolve(out);

if (!(await isEmpty(dir))) {
  fail(`${dir} isn't empty. Pick a new folder, so synthetic files never mix with real ones.`);
}

for (const { path, bytes } of buildCpapData(nights, zone)) {
  const target = join(dir, path);

  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

// The server needs this zone to convert the files' device-clock times.
process.stdout.write(
  `Wrote ${nights.length.toString()} ${patient} ${pluralize(nights.length, "night")} to ${dir}\n` +
    `AIRWAY_TIME_ZONE=${zone}\n`,
);
