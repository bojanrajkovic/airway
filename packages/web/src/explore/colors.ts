import type { Group, ResultColumn } from "@airway/contract/api/query";
import { EventType } from "@airway/contract/derived/values";
import type { ChartTheme, EventColor } from "../charts/theme.ts";

/**
 * Resolves to a group's line color, which is an event type's color or one of the ten series
 * colors. `index` 0 is `--color-series-1`.
 */
export type LineColor = { kind: "event"; event: EventColor } | { kind: "series"; index: number };

// tokens.css defines ten series colors.
const SERIES_COUNT = 10;

const EVENT_COLORS: Partial<Record<string, EventColor>> = {
  [EventType.ObstructiveApnea]: "obstructive",
  [EventType.CentralApnea]: "central",
  [EventType.Hypopnea]: "hypopnea",
  [EventType.UnclassifiedApnea]: "unclassified",
};

/**
 * Returns a group's line color. When the only breakdown is the events dataset's `type` and the
 * group's event type has an `--color-event-*` token, returns that event color, so the type matches
 * its color everywhere else in the app. Otherwise returns a series color by the group's rank.
 */
export function lineColor(group: Group, breakdowns: ResultColumn[]): LineColor {
  const [only] = group.breakdowns;
  const event =
    breakdowns.length === 1 && breakdowns[0]?.label === "type" && typeof only === "string"
      ? EVENT_COLORS[only]
      : undefined;

  return event === undefined
    ? { kind: "series", index: (group.rank - 1) % SERIES_COUNT }
    : { kind: "event", event };
}

/** Looks up `color` in the chart theme and returns its CSS color. */
export const colorValue = (color: LineColor, theme: ChartTheme): string =>
  color.kind === "event" ? theme.events[color.event] : (theme.series[color.index] ?? "");
