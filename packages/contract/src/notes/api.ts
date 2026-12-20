import { createInsertSchema } from "drizzle-zod";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";
import type { QuerySpec } from "../query/spec.ts";
import { ShortCode } from "./inputs.ts";
import { queryHistory } from "./schema.ts";

export {
  AddNote,
  ListNotes,
  NoteId,
  SaveFinding,
  ShortCode,
  ShortLink,
  UpdateNote,
} from "./inputs.ts";

/** A finding covers the nights from `firstNight` through `lastNight`, and its note shows both. */
export type FindingNights = { firstNight: Temporal.PlainDate; lastNight: Temporal.PlainDate };

/**
 * Returns the first and last night of a spec saved as a finding. Returns `relative_nights` for a
 * `last` range, because a finding re-runs its query and needs fixed dates.
 */
export function findingNights(spec: QuerySpec): Result<FindingNights, "relative_nights"> {
  const { nights } = spec;

  return "last" in nights
    ? err("relative_nights")
    : ok({
        firstNight: Temporal.PlainDate.from(nights.from),
        lastNight: Temporal.PlainDate.from(nights.to),
      });
}

/** `history.list` takes the previous page's `before` value and a page size. */
export const ListHistory = z.strictObject({
  before: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type ListHistory = z.infer<typeof ListHistory>;

/** Validates one run for the server to record. The server adds the author and the time. */
export const HistoryEntry = createInsertSchema(queryHistory, { shortCode: ShortCode })
  .pick({ shortCode: true, rowCount: true, truncated: true })
  .strict();
export type HistoryEntry = z.infer<typeof HistoryEntry>;
