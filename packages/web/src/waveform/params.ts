import { WaveformRange } from "@airway/contract/api/waveform";
import { InstantString, PlainDateString } from "@airway/contract/dates";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";

// Each time in the path is ISO text with `Z` or an offset, such as `2030-01-08T08:12:00Z`.
// `pipe` runs `WaveformRange`'s order check only after the text parses.
const WaveformParams = z
  .object({ night: PlainDateString, from: InstantString, to: InstantString })
  .pipe(WaveformRange);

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
