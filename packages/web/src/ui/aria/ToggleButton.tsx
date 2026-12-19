import {
  ToggleButton as RACToggleButton,
  type ToggleButtonProps as RACToggleButtonProps,
} from "react-aria-components/ToggleButton";
import tab from "../Tab.module.css";

/**
 * Renders a toggle as a tab: muted text, and bold underlined text when it's selected. Put it in a
 * `ToggleButtonGroup`.
 */
export function ToggleButton(props: Omit<RACToggleButtonProps, "className">): React.JSX.Element {
  return <RACToggleButton {...props} className={tab.tab} />;
}
