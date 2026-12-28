import { cn } from "cn";
import type { EventColor } from "../charts/theme.ts";
import type { LineColor } from "./colors.ts";

const SERIES = [
  "stroke-series-1",
  "stroke-series-2",
  "stroke-series-3",
  "stroke-series-4",
  "stroke-series-5",
  "stroke-series-6",
  "stroke-series-7",
  "stroke-series-8",
  "stroke-series-9",
  "stroke-series-10",
];
const EVENTS: Record<EventColor, string> = {
  obstructive: "stroke-event-obstructive",
  central: "stroke-event-central",
  hypopnea: "stroke-event-hypopnea",
  unclassified: "stroke-event-unclassified",
};

/** Renders a short line in a group's chart color, for a legend or a table row. */
export function Swatch({ color }: { color: LineColor }): React.JSX.Element {
  const stroke = color.kind === "event" ? EVENTS[color.event] : SERIES[color.index];

  return (
    <svg aria-hidden="true" className={cn("h-2 w-4 flex-none stroke-2", stroke)} viewBox="0 0 16 6">
      <line x1="0" x2="16" y1="3" y2="3" />
    </svg>
  );
}
