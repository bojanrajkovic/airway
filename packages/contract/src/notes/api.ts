import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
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
