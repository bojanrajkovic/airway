// Reads each night's PLD files into columns for the samples table.
import { ResultAsync } from "neverthrow";
import { toInstant } from "@airway/contract/clock";
import { PLD_SAMPLE_COLUMNS } from "@airway/contract/registry/signals";
import { decimalsForStep } from "@airway/contract/registry/units";
import { AIRSENSE, PLD_SAMPLE_SECONDS, step, type DataLabel } from "@airway/edf/airsense";
import type { EdfSignalFile } from "@airway/edf/file";
import {
  ATTR_AIRWAY_INGEST_FILES,
  ATTR_AIRWAY_INGEST_ROWS,
  ATTR_AIRWAY_NIGHT,
} from "../../attributes.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import { fileError, type EdfFileError, type EdfFiles, type FileCheck } from "../files/edf.ts";
import { roundAll } from "./round.ts";
import type { PlannedNight } from "./segments.ts";

/** Names a column of the samples table that holds a PLD signal. */
export type SampleColumn = (typeof PLD_SAMPLE_COLUMNS)[number][1];

type PldLabel = DataLabel<typeof AIRSENSE.pld>;

/**
 * Resolves to one PLD file's sample rows in column-major form. A worker can transfer the arrays to
 * the main thread without copying them. Row `i` is element `i` of each array.
 */
export type SampleBlock = {
  segment: number;
  session: number;
  /** Lists each sample's time in milliseconds since the Unix epoch, `PLD_SAMPLE_SECONDS` apart. */
  ts: Float64Array;
  /**
   * Maps each samples column to its values, rounded to the signal's step. NaN marks a value that
   * the machine didn't record.
   */
  signals: Record<SampleColumn, Float64Array>;
};

/** Resolves to a night's sample blocks and the checksum checks of the PLD files they came from. */
export type SampleBlocks = { blocks: SampleBlock[]; checks: FileCheck[] };

/**
 * Returns one PLD file's samples as columns, with the first row at `start`. Rounds each signal's
 * values in place to the step in that signal's header.
 */
export function toSamples(
  file: EdfSignalFile<PldLabel>,
  start: Temporal.Instant,
): Pick<SampleBlock, "ts" | "signals"> {
  const headers = new Map(file.signals.map((signal) => [signal.label, signal]));
  const rounded = (label: PldLabel): Float64Array => {
    const values = file.samples[label];
    const header = headers.get(label);
    const decimals = header === undefined ? 0 : decimalsForStep(step(header));

    return roundAll(values, decimals, values);
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- PLD_SAMPLE_COLUMNS lists every SampleColumn, but Object.fromEntries types its keys as string
  const signals = Object.fromEntries(
    PLD_SAMPLE_COLUMNS.map(([label, column]) => [column, rounded(label)]),
  ) as Record<SampleColumn, Float64Array>;

  const count = file.samples["MaskPress.2s"].length;
  const ts = new Float64Array(count);
  const first = start.epochMilliseconds;

  for (let i = 0; i < count; i += 1) {
    ts[i] = first + i * PLD_SAMPLE_SECONDS * 1000;
  }

  return { ts, signals };
}

/** Reads a night's PLD files into sample blocks. */
export class SampleReader {
  constructor(private readonly edf: Pick<EdfFiles, "read">) {}

  /**
   * Reads every PLD file attached to the night's segments and returns one `SampleBlock` per file,
   * with each file's checksum checks. Converts each header's device-clock start time to an instant
   * in `zone`. The method's span records the night, the number of PLD files, and the number of
   * rows.
   */
  @Traced()
  read({ night, zone, segments }: PlannedNight): ResultAsync<SampleBlocks, EdfFileError> {
    const plds = segments.flatMap(({ segment, session, plds }) =>
      plds.map((file) => ({ segment, session, path: file.path })),
    );
    const span = currentSpan();

    span.setAttributes({
      [ATTR_AIRWAY_NIGHT]: night.toString(),
      [ATTR_AIRWAY_INGEST_FILES]: plds.length,
    });

    return ResultAsync.combine(
      plds.map(({ segment, session, path }) =>
        ResultAsync.fromPromise(this.edf.read(path, AIRSENSE.pld), fileError).map(
          ({ file, check }) => ({
            block: {
              segment,
              session,
              ...toSamples(file, toInstant(file.header.start, zone)),
            } satisfies SampleBlock,
            check,
          }),
        ),
      ),
    ).map((read) => {
      const blocks = read.map(({ block }) => block);

      span.setAttribute(
        ATTR_AIRWAY_INGEST_ROWS,
        blocks.reduce((sum, { ts }) => sum + ts.length, 0),
      );

      return { blocks, checks: read.map(({ check }) => check) };
    });
  }
}
