import type { TimeRange } from "./extent.ts";
import { getRangeBox } from "./selection.ts";

/**
 * Draws a box over the part of `range` that `stretch` covers. Returns null when they don't
 * overlap.
 * The borders are always visible, so a short stretch is still two pixels wide when the
 * chart shows the whole night.
 * `children` can use container queries to respond to the box's width.
 */
export function Shade({
  range,
  stretch,
  className,
  children,
}: {
  range: TimeRange;
  stretch: TimeRange;
  className: string;
  children: React.ReactNode;
}): React.JSX.Element | null {
  const shade = getRangeBox(stretch, range);

  return shade === null ? null : (
    <div
      className={`@container absolute inset-y-0 -z-10 box-border flex items-start justify-center overflow-hidden border-x pt-7 text-xs whitespace-nowrap text-muted-foreground ${className}`}
      style={{
        // The box is at least 2 pixels wide, and it stays inside the chart.
        left: `min(${(shade.left * 100).toString()}%, 100% - 2px)`,
        width: `${(shade.width * 100).toString()}%`,
      }}
    >
      {children}
    </div>
  );
}
