import { MARKER_PATHS, type Marker } from "./markers.ts";
import styles from "./MarkerShape.module.css";

/**
 * Renders the shape that a chart draws for a `kind` of marker, for a legend's key. Screen readers
 * skip it, so the key's text names the marker.
 */
export function MarkerShape({ kind }: { kind: Marker["kind"] }): React.JSX.Element {
  return (
    <svg aria-hidden="true" className={styles.shape} viewBox="0 0 10 10">
      <path d={MARKER_PATHS[kind]} />
    </svg>
  );
}
