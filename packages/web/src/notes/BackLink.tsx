import { Link } from "@tanstack/react-router";
import styles from "./BackLink.module.css";

/**
 * Renders the "← Notes" link, which opens the list with the current `?category=`. CSS shows the
 * link only below 1024 px, where the list is hidden while a child page is open.
 */
export function BackLink(): React.JSX.Element {
  return (
    <Link className={styles.back} to="/notes" search>
      ← Notes
    </Link>
  );
}
