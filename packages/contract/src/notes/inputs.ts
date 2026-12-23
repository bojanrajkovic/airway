import { z } from "zod";
import { Instant, PlainDate } from "../dates.ts";
import { valuesOf } from "../enum.ts";
import { DatePrecision, MAX_BODY_LENGTH, NoteCategory } from "./values.ts";

/**
 * Checks a note's text. The text must contain a non-whitespace character and be at most
 * `MAX_BODY_LENGTH` characters long. The check counts characters as Postgres does, so an emoji
 * counts as one character, where JavaScript's `length` counts two.
 */
const Body = z
  .string()
  .regex(/\S/v, "is empty")
  // oxlint-disable-next-line typescript/no-misused-spread -- Postgres's char_length counts code points
  .refine((body) => [...body].length <= MAX_BODY_LENGTH, {
    error: `is longer than ${MAX_BODY_LENGTH.toLocaleString("en")} characters`,
  });

/** Validates the `{ id }` object that `/notes/<id>` and every note procedure accept. */
export const NoteId = z.strictObject({ id: z.number().int().positive() });

/** Validates a short link's code, which is ten characters of lowercase Crockford base32. */
export const ShortCode = z.string().regex(/^[0-9a-hjkmnp-tv-z]{10}$/v, "isn't a short code");

/** Takes a short link or a bare short code and returns the code. */
export const ShortLink = z
  .string()
  .transform((link) => link.trim().split("/").at(-1))
  .pipe(ShortCode);

/**
 * Lists the categories that a person or agent can choose when adding a note. Saving a finding is
 * the only way to create a `finding` note, because every `finding` note needs a query.
 */
const WRITABLE_CATEGORIES = valuesOf(NoteCategory).filter(
  (category) => category !== NoteCategory.Finding,
);

/**
 * Validates the input of `notes.add` and MCP's `add_note`. The server sets the author, so the
 * schema rejects an input that has an author field. The database checks that the dates match
 * `datePrecision` and that each range is in order.
 */
export const AddNote = z.strictObject({
  firstNight: PlainDate,
  lastNight: PlainDate.nullish(),
  datePrecision: z.enum(DatePrecision).optional(),
  startsAt: Instant.nullish(),
  endsAt: Instant.nullish(),
  category: z.enum(WRITABLE_CATEGORIES),
  body: Body,
});
export type AddNote = z.infer<typeof AddNote>;

/**
 * Validates the input of `notes.update`, which is the note's ID, the fields to change, and
 * `loadedUpdatedAt`. `loadedUpdatedAt` is the note's `updatedAt` at the time the caller loaded the
 * note, or null if nobody had edited the note. A finding note is read-only except for its body.
 */
export const UpdateNote = AddNote.partial()
  .extend({ ...NoteId.shape, loadedUpdatedAt: Instant.nullable() })
  .strict();
export type UpdateNote = z.infer<typeof UpdateNote>;

/**
 * Validates the input of `notes.list` and MCP's `list_notes`. Each field that's set narrows the
 * list.
 */
export const ListNotes = z.strictObject({
  from: PlainDate.optional(),
  to: PlainDate.optional(),
  category: z.enum(NoteCategory).optional(),
});
export type ListNotes = z.infer<typeof ListNotes>;

/**
 * Validates the input of MCP's `save_finding`, which is the builder query's short code and the
 * finding's text.
 */
export const SaveFinding = z.strictObject({
  shortCode: ShortCode,
  body: Body,
});
export type SaveFinding = z.infer<typeof SaveFinding>;

/** `history.list` takes the previous page's `before` value and a page size. */
export const ListHistory = z.strictObject({
  before: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type ListHistory = z.infer<typeof ListHistory>;
