import { MACHINE_SETTING } from "@airway/contract/derived/values";
import type { SettingsChangeRow } from "./rows.ts";
import type { StrDay, UsedStrDay } from "./str.ts";

/**
 * Compares each used day's settings with the previous used day's, and returns a row for each
 * setting that changed. When the two days come from different machines, the function also returns a
 * `MACHINE_SETTING` row, even if every setting is the same. It skips unused days, and returns rows
 * only for days on or after `from`, but the previous used day can be earlier. Days with no DATALOG
 * folder are included.
 */
export function findSettingsChanges(
  days: readonly StrDay[],
  from: Temporal.PlainDate,
): SettingsChangeRow[] {
  const used = days.filter((day): day is UsedStrDay => day.used);

  return used.flatMap((day, i) => {
    const previous = used[i - 1];

    if (previous === undefined || Temporal.PlainDate.compare(day.day, from) < 0) {
      return [];
    }

    const machine: SettingsChangeRow[] =
      previous.serial === day.serial
        ? []
        : [{ night: day.day, setting: MACHINE_SETTING, old_value: null, new_value: null }];
    const settings = Object.entries(day.settings).flatMap(
      ([setting, value]): SettingsChangeRow[] => {
        const before = previous.settings[setting] ?? null;

        return before === value
          ? []
          : [{ night: day.day, setting, old_value: before, new_value: value }];
      },
    );

    return [...machine, ...settings];
  });
}
