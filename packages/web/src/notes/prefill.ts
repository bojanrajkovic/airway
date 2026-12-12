// Fills in the new note form from the night and the time range in the page's address.
import { nightOpens } from "@airway/contract/clock";
import { DatePrecision } from "@airway/contract/notes/values";
import type { z } from "zod";
import { parseWaveformParams } from "../waveform/params.ts";
import { clockTime, type NoteFormValues } from "./noteInput.ts";
import type { NewNoteSearch } from "./params.ts";
import type { InstantRange } from "./toInstantRange.ts";

const EMPTY: NoteFormValues = {
  firstNight: null,
  lastNight: null,
  datePrecision: DatePrecision.Day,
  category: null,
  from: null,
  to: null,
  body: "",
};

/** The form shows this line when `notePrefill` filled in the night and the time range. */
export const PREFILLED_NOTICE = "The waveform viewer filled in the night and the time range.";

/** The form shows this line when `notePrefill` can't use the address's night or time range. */
export const INVALID_NOTICE =
  "This link's night or time range isn't valid, so the form starts empty.";

/**
 * Resolves to the new note form's starting state:
 *
 * - `values`: the form's starting values
 * - `range`: the time range from the address, or null. `NewNotePage` passes it to the form as
 *   `storedRange`.
 * - `notice`: the line that the form shows under its title, or null
 */
export type NotePrefill = {
  values: NoteFormValues;
  range: InstantRange | null;
  notice: string | null;
};

/**
 * Returns the new note form's starting state for the address's `night`, `from`, and `to` search
 * params:
 *
 * - Without any of the three, the form starts empty.
 * - With a night and a time range inside that night, the form starts with First night set to the
 *   night, and with From and To set to the range's clock times in `zone`.
 * - Otherwise the form starts empty and shows `INVALID_NOTICE`. This case includes a missing
 *   param, a param that doesn't parse, a range that ends at or before its start, and a range
 *   outside the night. A range is inside the night when it starts at or after the instant that
 *   the night opens and ends at or before the instant that the next night opens.
 */
export function notePrefill(
  { night, from, to }: Pick<z.infer<typeof NewNoteSearch>, "night" | "from" | "to">,
  zone: string,
): NotePrefill {
  if (night === undefined && from === undefined && to === undefined) {
    return { values: EMPTY, range: null, notice: null };
  }

  const invalid: NotePrefill = { values: EMPTY, range: null, notice: INVALID_NOTICE };

  // A missing param becomes an empty string, which `parseWaveformParams` rejects.
  return parseWaveformParams({ night: night ?? "", from: from ?? "", to: to ?? "" })
    .map((range): NotePrefill => {
      const inside =
        Temporal.Instant.compare(range.from, nightOpens(range.night, zone)) >= 0 &&
        Temporal.Instant.compare(range.to, nightOpens(range.night.add({ days: 1 }), zone)) <= 0;

      return inside
        ? {
            values: {
              ...EMPTY,
              firstNight: range.night,
              from: clockTime(range.from, zone),
              to: clockTime(range.to, zone),
            },
            range: { startsAt: range.from, endsAt: range.to },
            notice: PREFILLED_NOTICE,
          }
        : invalid;
    })
    .unwrapOr(invalid);
}
