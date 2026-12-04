import type { ColumnUnit } from "@airway/contract/registry/units";
import { formatMeasure, shortNightLabel } from "../lib/format.ts";
import { axisTitle, type TimeAxis } from "./axes.ts";
import styles from "./Chart.module.css";
import { echarts, type TooltipParams } from "./echarts.ts";
import { MARKER_PATHS, type Marker, type MarkerBucket } from "./markers.ts";

const { encodeHTML } = echarts.format;

/** Resolves to a tooltip row: a label, a value, and the marker shape that goes before the value. */
type Row = { label: string; value: string; marker: Marker["kind"] | null };

/** Returns the inline SVG of a marker's shape. */
function markerSvg(kind: Marker["kind"]): string {
  const path = `<path d="${MARKER_PATHS[kind]}"/>`;

  return `<svg class="${styles.marker}" viewBox="0 0 10 10" aria-hidden="true">${path}</svg>`;
}

/**
 * Returns a tooltip's markup: an escaped `title`, then `rows`, each with an escaped label and
 * value.
 */
function tooltipHtml(title: string, rows: Row[]): string {
  const lines = rows.map(({ label, value, marker }) => {
    const labelHtml = `<span class="${styles.label}">${encodeHTML(label)}</span>`;
    const shape = marker === null ? "" : markerSvg(marker);

    return `<div class="${styles.row}">${labelHtml}<span>${shape}${encodeHTML(value)}</span></div>`;
  });

  const titleHtml = `<div class="${styles.title}">${encodeHTML(title)}</div>`;

  return `<div class="${styles.tooltip}">${titleHtml}${lines.join("")}</div>`;
}

/** Returns the point's y value. A point on a time axis is an `[x, y]` pair. */
function yValue(value: unknown): number | null {
  const y: unknown = Array.isArray(value) ? value[1] : value;

  return typeof y === "number" ? y : null;
}

/**
 * Returns the formatter for a chart's axis tooltip. The tooltip shows the hovered time in `zone`,
 * then each series' name and value, rounded to its unit's decimals. `units` lists each series'
 * unit in series order. After the series, the tooltip lists the night, shape, and label of each
 * marker in the hovered bucket. The formatter escapes every interpolated string with ECharts'
 * `encodeHTML`, so a series name such as `<img src=x>` shows as text. The markup uses classes,
 * because the page's CSP blocks inline styles.
 */
export function axisTooltip(
  axis: TimeAxis,
  units: ColumnUnit[],
  markers: MarkerBucket[],
  zone: string,
): (params: TooltipParams) => string {
  return (params) => {
    const points = Array.isArray(params) ? params : [params];
    // ECharts sets `axisValue` on each point of an axis tooltip, but its types don't declare it.
    const first = points[0];
    const axisValue: unknown = first !== undefined && "axisValue" in first ? first.axisValue : null;

    if (typeof axisValue !== "string" && typeof axisValue !== "number") {
      return "";
    }

    const rows = points.flatMap(({ seriesIndex, seriesName, value }): Row[] => {
      const unit = seriesIndex === undefined ? undefined : units[seriesIndex];
      const measure = unit === undefined ? null : formatMeasure(yValue(value), unit);

      return measure === null ? [] : [{ label: seriesName ?? "", value: measure, marker: null }];
    });
    const marks = (
      markers.find(({ bucket }) => bucket.toString() === axisValue)?.markers ?? []
    ).map(({ kind, night, label }): Row => ({
      label: shortNightLabel(night),
      value: label,
      marker: kind,
    }));

    return tooltipHtml(axisTitle(axis, axisValue, zone), [...rows, ...marks]);
  };
}
