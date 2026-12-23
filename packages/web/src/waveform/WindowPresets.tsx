import { ToggleButton } from "../ui/aria/ToggleButton.tsx";
import { ToggleButtonGroup } from "../ui/aria/ToggleButtonGroup.tsx";
import type { TimeRange } from "./extent.ts";
import { getPresetWindow, findSelectedPreset, WindowPreset } from "./presetWindow.ts";

const LABELS: Record<WindowPreset, string> = {
  [WindowPreset.OneMinute]: "1 min",
  [WindowPreset.FiveMinutes]: "5 min",
  [WindowPreset.ThirtyMinutes]: "30 min",
  [WindowPreset.Session]: "Session",
  [WindowPreset.Night]: "Night",
};
const PRESETS = Object.values(WindowPreset);

/**
 * Resolves to:
 *
 * - `range`: the stretch that the viewer shows
 * - `extent`: the night's extent
 * - `sessions`: the night's sessions, in time order
 * - `onMove`: the function that receives a preset's stretch when the reader presses its button
 */
type WindowPresetsProps = {
  range: TimeRange;
  extent: TimeRange;
  sessions: readonly TimeRange[];
  onMove: (range: TimeRange) => void;
};

/**
 * Renders a button for each preset: "1 min", "5 min", "30 min", "Session", and "Night".
 * `getPresetWindow` returns the stretch that a pressed button shows, and `findSelectedPreset`
 * returns the button that shows as selected. On a night without sessions, "Session" is disabled.
 */
export function WindowPresets({
  range,
  extent,
  sessions,
  onMove,
}: WindowPresetsProps): React.JSX.Element {
  const selected = findSelectedPreset(range, extent, sessions);

  return (
    <ToggleButtonGroup
      aria-label="Window length"
      onSelectionChange={(keys) => {
        const pressed = PRESETS.find((preset) => keys.has(preset));

        // When the reader presses the selected preset, the group reports an empty selection, and
        // the stretch stays as it is.
        if (pressed !== undefined) {
          onMove(getPresetWindow(pressed, range, extent, sessions));
        }
      }}
      selectedKeys={selected === null ? [] : [selected]}
      selectionMode="single"
    >
      {PRESETS.map((preset) => (
        <ToggleButton
          id={preset}
          isDisabled={preset === WindowPreset.Session && sessions.length === 0}
          key={preset}
        >
          {LABELS[preset]}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
