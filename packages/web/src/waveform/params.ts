import type { WaveformRange } from "@airway/contract/api/waveform";
import { PlainDateString } from "@airway/contract/dates";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";

// Each time in the path is ISO text with `Z` or an offset, such as `2030-01-08T08:12:00Z`.
const InstantString = z.iso
  .datetime({ offset: true })
  .transform((text) => Temporal.Instant.from(text));

// The order check is in a second schema, because `pipe` runs it only on parsed instants. A
// `refine` on the object would also run on text that failed to parse.
const WaveformParams = z
  .object({ night: PlainDateString, from: InstantString, to: InstantString })
  .pipe(
    z.custom<WaveformRange>().refine(({ from, to }) => Temporal.Instant.compare(from, to) < 0, {
      error: "`from` must be before `to`",
    }),
  );

/**
 * Parses the waveform route's `night`, `from`, and `to` path params into a `WaveformRange`.
 * Returns a `ZodError` when:
 *
 * - the night isn't an ISO date
 * - a time isn't an ISO date and time with an offset
 * - `from` isn't before `to`
 */
export function parseWaveformParams(params: {
  night: string;
  from: string;
  to: string;
}): Result<WaveformRange, z.ZodError> {
  const parsed = WaveformParams.safeParse(params);

  return parsed.success ? ok(parsed.data) : err(parsed.error);
}
