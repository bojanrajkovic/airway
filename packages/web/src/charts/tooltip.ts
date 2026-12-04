import type { ColumnUnit } from "@airway/contract/registry/units";
import { formatMeasure } from "../lib/format.ts";
import { axisTitle, type TimeAxis } from "./axes.ts";
import styles from "./Chart.module.css";
import { echarts, type TooltipParams } from "./echarts.ts";

/** Returns the point's y value. A point on a time axis is an `[x, y]` pair. */
function yValue(value: unknown): number | null {
  const y: unknown = Array.isArray(value) ? value[1] : value;

  return typeof y === "number" ? y : null;
}

/**
 * Returns the formatter for a chart's axis tooltip. The tooltip shows the hovered time in `zone`,
 * then each series' name and value, rounded to its unit's decimals. `units` lists each series'
 * unit in series order. The formatter escapes every interpolated string with ECharts'
 * `encodeHTML`, so a series name such as `<img src=x>` shows as text. The markup uses classes,
 * because the page's CSP blocks inline styles.
 */
export function axisTooltip(
  axis: TimeAxis,
  units: ColumnUnit[],
  zone: string,
): (params: TooltipParams) => string {
  const { encodeHTML } = echarts.format;

  return (params) => {
    const points = Array.isArray(params) ? params : [params];
    // ECharts sets `axisValue` on each point of an axis tooltip, but its types don't declare it.
    const first = points[0];
    const axisValue: unknown = first !== undefined && "axisValue" in first ? first.axisValue : null;

    if (typeof axisValue !== "string" && typeof axisValue !== "number") {
      return "";
    }

    const rows = points.flatMap(({ seriesIndex, seriesName, value }) => {
      const unit = seriesIndex === undefined ? undefined : units[seriesIndex];

      if (unit === undefined) {
        return [];
      }

      const label = `<span class="${styles.label}">${encodeHTML(seriesName ?? "")}</span>`;
      const measure = `<span>${encodeHTML(formatMeasure(yValue(value), unit))}</span>`;

      return [`<div class="${styles.row}">${label}${measure}</div>`];
    });
    const time = encodeHTML(axisTitle(axis, axisValue, zone));
    const title = `<div class="${styles.title}">${time}</div>`;

    return `<div class="${styles.tooltip}">${title}${rows.join("")}</div>`;
  };
}
