import { MARKER_PATHS, type Marker } from "./markers.ts";

/**
 * Renders the shape of a `kind` of marker for a legend's key. The SVG is hidden from screen
 * readers because the key's text is the marker's name.
 */
export function MarkerShape({ kind }: { kind: Marker["kind"] }): React.JSX.Element {
  return (
    <svg aria-hidden="true" className="size-2 fill-marker-glyph" viewBox="0 0 10 10">
      <path d={MARKER_PATHS[kind]} />
    </svg>
  );
}
