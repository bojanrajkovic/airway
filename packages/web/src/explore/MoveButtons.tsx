import { useRef } from "react";
import { Button } from "../ui/aria/Button.tsx";
import styles from "./MoveButtons.module.css";

/**
 * Resolves to the props of `MoveButtons`. `findMove` returns the function that moves the clause one
 * step earlier (-1) or later (1), or undefined when the clause can't move that way.
 */
type MoveButtonsProps = { findMove: (step: -1 | 1) => (() => void) | undefined };

/**
 * Renders the Move earlier and Move later buttons of a clause's popover.
 *
 * - Each button is disabled when the clause can't move in that button's direction.
 * - While either button has focus, the Left and Right arrow keys also move the clause.
 * - When a move disables the button that has focus, focus moves to the other button.
 */
export function MoveButtons({ findMove }: MoveButtonsProps): React.JSX.Element {
  const buttons = useRef<HTMLDivElement>(null);

  const move = (step: -1 | 1): void => {
    findMove(step)?.();

    // The callback runs in the next frame, after React updates which buttons are disabled.
    requestAnimationFrame(() => {
      const [earlier, later] = buttons.current?.querySelectorAll("button") ?? [];

      if (earlier?.disabled === true) {
        later?.focus();
      } else if (later?.disabled === true) {
        earlier?.focus();
      }
    });
  };

  const renderButton = (text: string, step: -1 | 1): React.JSX.Element => (
    <Button
      isDisabled={findMove(step) === undefined}
      onKeyDown={(event) => {
        const pressed = ({ ArrowLeft: -1, ArrowRight: 1 } as const)[event.key];

        // Ignore an arrow key pressed with a modifier, because the combination can be a browser
        // shortcut, such as Alt+Left for Back.
        if (
          pressed === undefined ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        ) {
          // By default, React Aria stops the event here, so Escape wouldn't reach the popover and
          // close it.
          event.continuePropagation();

          return;
        }

        event.preventDefault();
        move(pressed);
      }}
      onPress={() => {
        move(step);
      }}
      variant="secondary"
    >
      {text}
    </Button>
  );

  return (
    <div className={styles.move} ref={buttons}>
      {renderButton("Move earlier", -1)}
      {renderButton("Move later", 1)}
    </div>
  );
}
