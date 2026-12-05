// The web app imports these values, so keep drizzle imports out of this file.

/** A note's body can be at most this many characters long. */
export const MAX_BODY_LENGTH = 32_000;

/** Lists the categories that a note can be in. A `finding` note also has a row in `findings`. */
export enum NoteCategory {
  Procedure = "procedure",
  Study = "study",
  Medication = "medication",
  Illness = "illness",
  Equipment = "equipment",
  Finding = "finding",
  Other = "other",
}

/** Lists the precisions that a note's dates can have. */
export enum DatePrecision {
  Day = "day",
  Month = "month",
  Year = "year",
}

/** Lists the kinds of query that a short link can open. */
export enum ShortLinkKind {
  Spec = "spec",
  Sql = "sql",
}
