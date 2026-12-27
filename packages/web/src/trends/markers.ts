import type { Note } from "@airway/contract/api/procedures";
import type { SettingChange } from "@airway/contract/api/summary";
import { MACHINE_SETTING } from "@airway/contract/derived/values";
import type { Marker } from "../charts/markers.ts";

/** Resolves to the fields of a note that its marker reads. */
export type MarkedNote = Pick<Note, "firstNight" | "body">;

// Keeps a long note from filling the chart's tooltip.
const LABEL_LENGTH = 60;

const formatSettingValue = (value: number | null): string => (value === null ? "–" : String(value));

/** Returns a note's first line, cut to `LABEL_LENGTH` characters with an ellipsis. */
function formatNoteLabel(body: string): string {
  const [line = ""] = body.trim().split("\n");

  return line.length > LABEL_LENGTH ? `${line.slice(0, LABEL_LENGTH - 1)}…` : line;
}

/**
 * Returns the chart markers for settings changes and notes. A settings change becomes a diamond
 * labeled with the setting and its old and new values, such as "EPR 3 → 2". A machine change becomes a
 * diamond labeled "Machine changed". A note becomes a triangle on the night it starts, labeled with
 * its first line.
 */
export function buildTrendMarkers(changes: SettingChange[], notes: MarkedNote[]): Marker[] {
  return [
    ...changes.map(({ night, setting, oldValue, newValue }): Marker => ({
      kind: "settings",
      night,
      label:
        setting === MACHINE_SETTING
          ? "Machine changed"
          : `${setting} ${formatSettingValue(oldValue)} → ${formatSettingValue(newValue)}`,
    })),
    ...notes.map(({ firstNight, body }): Marker => ({
      kind: "note",
      night: firstNight,
      label: formatNoteLabel(body),
    })),
  ];
}
