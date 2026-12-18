import { MARKER_PATHS, type Marker } from "./markers.ts";
import styles from "./MarkerShape.module.css";

/**
 * Renders the shape of a `kind` of marker for a legend's key. The SVG is hidden from screen readers because the key's text is the marker's name.
 */
export function MarkerShape({ kind }: { kind: Marker["kind"] }): React.JSX.Element {
  return (
    <svg aria-hidden="true" className={styles.shape} viewBox="0 0 10 10">
      <path d={MARKER_PATHS[kind]} />
    </svg>
  );
}
