import clsx from "clsx";
import type { LineColor } from "./colors.ts";
import styles from "./Swatch.module.css";

const SERIES = [
  styles.series0,
  styles.series1,
  styles.series2,
  styles.series3,
  styles.series4,
  styles.series5,
  styles.series6,
  styles.series7,
  styles.series8,
  styles.series9,
];

/** Renders a short line in a group's chart color, for a legend or a table row. */
export function Swatch({ color }: { color: LineColor }): React.JSX.Element {
  const stroke = color.kind === "event" ? styles[color.event] : SERIES[color.index];

  return (
    <svg aria-hidden="true" className={clsx(styles.swatch, stroke)} viewBox="0 0 16 6">
      <line x1="0" x2="16" y1="3" y2="3" />
    </svg>
  );
}
