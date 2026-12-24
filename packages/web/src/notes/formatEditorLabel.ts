import type { Note } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";

/** Returns the label for the note's last editor, or null when nobody has edited the note. */
export function formatEditorLabel({
  updatedByEmail: email,
  updatedByName: name,
  updatedByChannel: channel,
}: Note): string | null {
  return email === null || name === null || channel === null
    ? null
    : formatAuthorLabel({ email, name, channel });
}
