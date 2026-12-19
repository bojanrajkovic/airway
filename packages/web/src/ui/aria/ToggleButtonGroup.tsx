import {
  ToggleButtonGroup as RACToggleButtonGroup,
  type ToggleButtonGroupProps,
} from "react-aria-components/ToggleButtonGroup";
import tab from "../Tab.module.css";

/** Renders a row of `ToggleButton` tabs. */
export function ToggleButtonGroup(
  props: Omit<ToggleButtonGroupProps, "className">,
): React.JSX.Element {
  return <RACToggleButtonGroup {...props} className={tab.tabs} />;
}
