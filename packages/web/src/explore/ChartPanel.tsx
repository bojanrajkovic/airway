import type { ResultColumn } from "@airway/contract/api/query";
import { CalculationOp, type QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatAxisTitle } from "../charts/axes.ts";
import { Chart } from "../charts/Chart.tsx";
import { MARKER_KINDS, MARKER_LABELS, type Marker } from "../charts/markers.ts";
import { MarkerShape } from "../charts/MarkerShape.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { getAxisBuckets, getChartKeyAction } from "./chartKeys.ts";
import type { ResultChart } from "./chartSeries.ts";
import { getColorValue, getLineColor } from "./colors.ts";
import { formatGroupLabel, STEP_PERIODS } from "./labels.ts";
import { buildLineSeries, buildYAxis } from "../components/lineSeries.ts";
import { toBucketX, pickBucket, type Selection } from "./selection.ts";
import { Swatch } from "./Swatch.tsx";

const NO_UNIT = { unit: "", decimals: 0 };

/**
 * Resolves to the pivoted result, the spec that produced it, the result's breakdown columns, the
 * ID of the table that describes the charts, the settings changes and notes to mark, and the rank
 * of the active group. A group is active while the pointer is over its table row or the row has
 * focus. `selection` is the selected group and bucket, and `onSelect` receives a chart click's
 * group and bucket. `formatGroupLabel` uses the breakdown columns to label each group.
 */
type ChartPanelProps = {
  chart: ResultChart;
  spec: QuerySpec;
  breakdowns: ResultColumn[];
  describedBy: string;
  markers: Marker[];
  active: number | null;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
};

/**
 * Returns the muted text after a chart's heading. For a count, the text says what it counts per
 * period, such as `events per week`. For any other calculation, the text is the unit.
 */
function formatHeadingDetail(column: ResultColumn, spec: QuerySpec, chart: ResultChart): string {
  const op = spec.calculations[Number(column.key.slice(1))]?.op;
  const period = `per ${STEP_PERIODS[chart.granularity]}`;

  if (op === CalculationOp.Count) {
    return `${spec.dataset} ${period}`;
  }

  return op === CalculationOp.CountDistinct ? period : (column.unit?.unit ?? "");
}

/**
 * Renders the legend of the charted groups, then one chart per calculation, then a caption with
 * the number of groups charted. Each chart is in a card and has a line per group. For a calculation that returns a time or a
 * date, it renders a line of text in place of the chart. With a `type` breakdown, each line uses
 * its event type's color; any other breakdown uses the series colors by rank. Each charted group's
 * line is solid, and a point with no value on either side renders as a dot. Each chart draws
 * `markers`, and the legend ends with a key for the settings change and note shapes. Each chart
 * emphasizes the active group's line. When the active group isn't one of the charted groups, each
 * chart adds the group's line as a dashed line. Each chart marks the selected bucket on the
 * selected group's line. On a chart with focus, the arrow keys move a pending selection, and Enter
 * passes it to `onSelect`.
 */
export function ChartPanel({
  chart,
  spec,
  breakdowns,
  describedBy,
  markers,
  active,
  selection,
  onSelect,
}: ChartPanelProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const height = useChartHeight();
  const groups = chart.groups.slice(0, chart.charted);
  const marked = markers.length > 0;
  const activeGroup = chart.groups.find(({ rank }) => rank === active);
  const [cursor, setCursor] = useState<{ chart: string; selection: Selection } | null>(null);

  return (
    <div className="flex flex-col gap-3">
      {groups.length === 0 && !marked ? null : (
        <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {groups.map((group) => (
            <li className="flex items-center gap-2" key={group.rank}>
              <Swatch color={getLineColor(group, breakdowns)} />
              {formatGroupLabel(group, breakdowns, zone)}
            </li>
          ))}
          {marked
            ? MARKER_KINDS.map((kind) => (
                <li className="flex items-center gap-1 text-muted-foreground" key={kind}>
                  <MarkerShape kind={kind} />
                  {MARKER_LABELS[kind]}
                </li>
              ))
            : null}
        </ul>
      )}
      {chart.calculations.map((calculation) => {
        const { column } = calculation;

        if (calculation.kind === "time") {
          return (
            <p className="text-muted-foreground" key={column.key}>
              <strong className="font-medium text-foreground">{column.label}</strong> is a{" "}
              {column.kind === "date" ? "date" : "time"}, so it isn’t charted. Its values are in the
              table.
            </p>
          );
        }

        const detail = formatHeadingDetail(column, spec, chart);
        const lines = calculation.lines.filter(
          ({ group }, index) => index < chart.charted || group.rank === active,
        );
        const series = lines.map(({ group, data, filled }, index) =>
          buildLineSeries({
            name: formatGroupLabel(group, breakdowns, zone),
            unit: column.unit ?? NO_UNIT,
            data,
            filled,
            color: getColorValue(getLineColor(group, breakdowns), theme),
            // A dashed line is the active group's when it isn't one of the charted groups.
            dashed: index >= chart.charted,
          }),
        );
        const charted = series.slice(0, chart.charted).map(({ name }) => name);
        // The arrow keys move a pending selection that only this chart draws. Enter passes it to
        // onSelect.
        const moved = cursor?.chart === column.key ? cursor.selection : null;
        const shown = moved ?? selection;
        const selectedIndex = lines.findIndex(({ group }) => group.rank === shown?.group.rank);
        const bucket = selectedIndex === -1 ? null : (shown?.bucket ?? null);

        return (
          <Card key={column.key} size="sm">
            <CardHeader className="flex items-baseline justify-between gap-2">
              <CardTitle className="flex-none">
                <h3>
                  {column.label} <span className="font-normal text-muted-foreground">{detail}</span>
                </h3>
              </CardTitle>
              {/* The arrow keys don't open the chart's tooltip, so a keyboard user reads the bucket
                  and the group here. The text truncates to fit the heading's line, so it appears
                  without moving the chart. */}
              <p aria-live="polite" className="min-w-0 truncate text-xs">
                {shown?.bucket === null || shown?.bucket === undefined
                  ? null
                  : `Selected: ${formatAxisTitle(chart.x, toBucketX(shown.bucket), zone)} · ${formatGroupLabel(shown.group, breakdowns, zone)}`}
              </p>
            </CardHeader>
            <CardContent>
              <Chart
                aria-describedby={describedBy}
                aria-label={`${column.label} ${detail}. ${charted.length === 1 ? "1 line" : `${String(charted.length)} lines`}: ${charted.join(", ")}. Press the arrow keys to move the selection and Enter to show its rows.`}
                height={height}
                {...(activeGroup === undefined
                  ? {}
                  : { highlight: formatGroupLabel(activeGroup, breakdowns, zone) })}
                onBlur={() => {
                  setCursor(null);
                }}
                onKeyDown={(event) => {
                  const buckets = getAxisBuckets(
                    chart.x,
                    calculation.lines.slice(0, chart.charted),
                  );
                  const action = getChartKeyAction(event.key, shown, groups, buckets);

                  if (action.kind !== "ignore") {
                    event.preventDefault();
                    setCursor({ chart: column.key, selection: action.selection });
                  }

                  if (action.kind === "select") {
                    onSelect(action.selection);
                  }
                }}
                onSelect={({ x, seriesIndex }) => {
                  const line = lines[seriesIndex];

                  if (line !== undefined) {
                    onSelect({ group: line.group, bucket: pickBucket(x) });
                  }
                }}
                option={{ yAxis: buildYAxis(lines) }}
                {...(bucket === null
                  ? {}
                  : { selected: { x: toBucketX(bucket), seriesIndex: selectedIndex } })}
                series={series}
                x={{ ...chart.x, markers }}
              />
            </CardContent>
          </Card>
        );
      })}
      {breakdowns.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          {chart.charted} of {chart.total} {chart.total === 1 ? "group" : "groups"} charted
        </p>
      )}
    </div>
  );
}
