import { SummaryStep } from "@airway/contract/api/summary";
import type { ColumnUnit } from "@airway/contract/registry/units";
import { formatMeasure, formatShortNightLabel } from "../lib/format.ts";
import { formatAxisTitle, type TimeAxis } from "./axes.ts";
import type { Series } from "./Chart.tsx";
import { echarts, type TooltipParams } from "./echarts.ts";
import { MARKER_PATHS, type Marker, type MarkerBucket } from "./markers.ts";
import type { EventColor } from "./theme.ts";

const { encodeHTML } = echarts.format;

/**
 * Resolves to the color of the square before a row's label, which is an event type's color or,
 * for `plain`, the text color.
 */
type Swatch = EventColor | "plain";

/**
 * Resolves to a tooltip row: a label, a value, and the marker shape that goes before the value.
 * A row with a `swatch` has a square in that color before its label.
 */
export type Row = { label: string; value: string; marker: Marker["kind"] | null; swatch?: Swatch };

const SWATCH = "mr-1 inline-block size-[0.75em]";
const SWATCH_CLASSES: Record<Swatch, string> = {
  plain: `${SWATCH} bg-foreground`,
  obstructive: `${SWATCH} bg-event-obstructive`,
  central: `${SWATCH} bg-event-central`,
  hypopnea: `${SWATCH} bg-event-hypopnea`,
  unclassified: `${SWATCH} bg-event-unclassified`,
};

/** Returns the inline SVG of a marker's shape. */
function renderMarkerSvg(kind: Marker["kind"]): string {
  const path = `<path d="${MARKER_PATHS[kind]}"/>`;

  return `<svg class="mr-1 inline-block size-[0.75em] fill-marker-glyph" viewBox="0 0 10 10" aria-hidden="true">${path}</svg>`;
}

/**
 * Returns a tooltip's markup: an escaped `title`, then `rows`, each with an escaped label and
 * value.
 */
export function renderTooltipHtml(title: string, rows: Row[]): string {
  const lines = rows.map(({ label, value, marker, swatch }) => {
    const square = swatch === undefined ? "" : `<span class="${SWATCH_CLASSES[swatch]}"></span>`;
    const labelHtml = `<span class="text-muted-foreground">${square}${encodeHTML(label)}</span>`;
    const shape = marker === null ? "" : renderMarkerSvg(marker);

    return `<div class="flex justify-between gap-3">${labelHtml}<span>${shape}${encodeHTML(value)}</span></div>`;
  });

  const titleHtml = `<div class="border-b pb-1 font-medium">${encodeHTML(title)}</div>`;

  return `<div class="flex min-w-36 flex-col gap-1 text-xs tabular-nums">${titleHtml}${lines.join("")}</div>`;
}

/**
 * Returns the hovered x value from `params`, the argument that ECharts passes to an axis tooltip's
 * formatter. ECharts sets the value as `axisValue` on each point of an axis tooltip, but the
 * ECharts types don't declare the property. Returns null when the first point's `axisValue` is
 * missing.
 */
export function getHoveredX(params: unknown): string | number | null {
  const first: unknown = Array.isArray(params) ? params[0] : params;
  const axisValue: unknown =
    typeof first === "object" && first !== null && "axisValue" in first ? first.axisValue : null;

  return typeof axisValue === "string" || typeof axisValue === "number" ? axisValue : null;
}

/** Returns the point's y value. A point on a time axis is an `[x, y]` pair. */
function getYValue(value: unknown): number | null {
  const y: unknown = Array.isArray(value) ? value[1] : value;

  return typeof y === "number" ? y : null;
}

/** Resolves to the fields of an axis tooltip point that `createAxisTooltip` reads. */
type AxisPoint = Pick<
  Exclude<TooltipParams, unknown[]>,
  "seriesIndex" | "seriesName" | "dataIndex" | "value"
>;

/**
 * Returns the formatter for a chart's axis tooltip. The tooltip shows the hovered time in `zone`,
 * then each series' name and value, rounded to its unit's decimals. The tooltip skips a point
 * whose index is in the series' `filled` set, because the series has no data at that point. After the series, the
 * tooltip lists the night, shape, and label of each marker in the hovered bucket. The formatter
 * escapes every interpolated string with ECharts' `encodeHTML`, so a series name such as
 * `<img src=x>` shows as text.
 */
export function createAxisTooltip(
  axis: TimeAxis,
  series: Pick<Series, "unit" | "filled">[],
  markers: MarkerBucket[],
  zone: string,
): (params: AxisPoint | AxisPoint[]) => string {
  return (params) => {
    const points = Array.isArray(params) ? params : [params];
    const axisValue = getHoveredX(params);

    if (axisValue === null) {
      return "";
    }

    const rows = points.flatMap(({ seriesIndex, seriesName, dataIndex, value }): Row[] => {
      const line = seriesIndex === undefined ? undefined : series[seriesIndex];

      if (line === undefined || line.filled?.has(dataIndex) === true) {
        return [];
      }

      return [
        {
          label: seriesName ?? "",
          value: formatMeasure(getYValue(value), line.unit),
          marker: null,
        },
      ];
    });
    const marks = (markers.find(({ x }) => String(x) === String(axisValue))?.markers ?? []).map(
      ({ kind, night, label }): Row => ({
        label: formatShortNightLabel(night),
        value: label,
        marker: kind,
      }),
    );

    return renderTooltipHtml(formatAxisTitle(axis, axisValue, zone), [...rows, ...marks]);
  };
}

/** Resolves to the fields of a tooltip point that `createCellTooltip` reads. */
type CellPoint = Pick<Exclude<TooltipParams, unknown[]>, "seriesIndex" | "value">;

/**
 * Returns the formatter for a heatmap cell's tooltip. A cell's value is `[x, start, number]`: the x
 * category, the row's first night as an ISO date, and the number of events, which can be a mean.
 * The tooltip's title is the row's night, week, or month, as `formatAxisTitle` formats it on a
 * `night` axis. Each date in the title has its year when the `hour` axis's rows cover more than one
 * calendar year. The tooltip's one row shows the x category, formatted by `formatAxisTitle`, and
 * the cell's number, rounded to its series' unit. When a number is above 0 but smaller than the
 * unit's last decimal place, the tooltip shows text such as "<0.1", because "0.0" would look like a
 * cell without events. Like `createAxisTooltip`'s formatter, this formatter escapes every
 * interpolated string and styles its markup with classes.
 */
export function createCellTooltip(
  axis: TimeAxis,
  units: ColumnUnit[],
  zone: string,
): (params: CellPoint | CellPoint[]) => string {
  const rows: TimeAxis = {
    kind: "night",
    ...(axis.kind === "hour"
      ? { step: axis.step, buckets: axis.buckets }
      : { step: SummaryStep.Night, buckets: [] }),
  };

  return (params) => {
    const point = Array.isArray(params) ? params[0] : params;
    const value = point?.value;
    const unit = point?.seriesIndex === undefined ? undefined : units[point.seriesIndex];

    if (!Array.isArray(value) || unit === undefined) {
      return "";
    }

    const [x, start, cell] = value;

    if (
      (typeof x !== "string" && typeof x !== "number") ||
      typeof start !== "string" ||
      typeof cell !== "number"
    ) {
      return "";
    }

    const smallest = 10 ** -unit.decimals;
    const text =
      cell > 0 && cell < smallest ? `<${formatMeasure(smallest, unit)}` : formatMeasure(cell, unit);

    return renderTooltipHtml(formatAxisTitle(rows, start, zone), [
      { label: formatAxisTitle(axis, x, zone), value: text, marker: null },
    ]);
  };
}
