import type { LinkProps } from "react-aria-components/Link";
import { Link } from "./aria/Link.tsx";
// Defines `button-base`.
import "./aria/utilities.css";
import styles from "./LinkButton.module.css";

/**
 * Resolves to React Aria's `Link` props without `className`, which `LinkButton` sets, and the
 * `variant` of the `Button` that the link looks like.
 */
export type LinkButtonProps = Omit<LinkProps, "className"> & { variant: "primary" | "secondary" };

/**
 * Renders a link that looks like a `Button` with the given `variant`. To link to a route, wrap
 * `LinkButton` with the router's `createLink`, which adds the `to`, `params`, and `search` props.
 */
export function LinkButton({ variant, ...props }: LinkButtonProps): React.JSX.Element {
  return <Link {...props} className={`button-base ${styles.link}`} data-variant={variant} />;
}
