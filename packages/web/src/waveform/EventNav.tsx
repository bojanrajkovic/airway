import type { WaveformEvent } from "@airway/contract/api/waveform";
import { Button } from "../ui/aria/Button.tsx";
import { getAdjacentEventWindow, Direction } from "./adjacentEvent.ts";
import styles from "./EventNav.module.css";
import type { TimeRange } from "./extent.ts";

/**
 * Resolves to:
 *
 * - `events`: the night's events
 * - `range`: the stretch that the viewer shows
 * - `extent`: the night's extent
 * - `onMove`: the function that receives the stretch around an event when the reader presses a
 *   button
 */
type EventNavProps = {
  events: readonly WaveformEvent[];
  range: TimeRange;
  extent: TimeRange;
  onMove: (range: TimeRange) => void;
};

const BUTTONS = [
  { direction: Direction.Previous, label: "Previous event" },
  { direction: Direction.Next, label: "Next event" },
] as const;

/**
 * Renders the "Previous event" and "Next event" buttons. `getAdjacentEventWindow` returns the
 * stretch that a pressed button shows, and a button is disabled when the function returns null.
 */
export function EventNav({ events, range, extent, onMove }: EventNavProps): React.JSX.Element {
  return (
    <div className={styles.nav}>
      {BUTTONS.map(({ direction, label }) => {
        const target = getAdjacentEventWindow(events, range, extent, direction);

        return (
          <Button
            isDisabled={target === null}
            key={direction}
            onPress={() => {
              if (target !== null) {
                onMove(target);
              }
            }}
            variant="secondary"
          >
            {label}
          </Button>
        );
      })}
    </div>
  );
}
