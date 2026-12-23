import type { Group, ResultColumn } from "@airway/contract/api/query";
import { EVENT_COLORS, type ChartTheme, type EventColor } from "../charts/theme.ts";

/**
 * Resolves to a group's line color, which is an event type's color or one of the ten series
 * colors. `index` 0 is `--color-series-1`.
 */
export type LineColor = { kind: "event"; event: EventColor } | { kind: "series"; index: number };

// tokens.css defines ten series colors.
const SERIES_COUNT = 10;
// The indexes of the series colors that no event type uses. --color-series-2, -3, -4, and -9 are
// the same colors as the four event tokens.
const UNLIKE_EVENTS = [0, 4, 5, 6, 7, 9];

/**
 * Returns a group's line color. When the only breakdown is the events dataset's `type` and the
 * group's event type has an `--color-event-*` token, returns that event color, so the type matches
 * its color everywhere else in the app. For an event type without a token, such as an arousal,
 * returns a series color that no event type uses, so the line's color differs from every event
 * color. For any other breakdown, returns a series color by the group's rank.
 */
export function getLineColor(group: Group, breakdowns: ResultColumn[]): LineColor {
  const [only] = group.breakdowns;

  if (breakdowns.length !== 1 || breakdowns[0]?.label !== "type" || typeof only !== "string") {
    return { kind: "series", index: (group.rank - 1) % SERIES_COUNT };
  }

  const event = EVENT_COLORS[only];

  return event === undefined
    ? { kind: "series", index: UNLIKE_EVENTS[(group.rank - 1) % UNLIKE_EVENTS.length] ?? 0 }
    : { kind: "event", event };
}

/** Looks up `color` in the chart theme and returns its CSS color. */
export const getColorValue = (color: LineColor, theme: ChartTheme): string =>
  color.kind === "event" ? theme.events[color.event] : (theme.series[color.index] ?? "");
