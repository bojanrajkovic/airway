import type { QueryResult } from "@airway/contract/api/query";
import { SummaryStep, type RangeSummary } from "@airway/contract/api/summary";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { buildHeatmapSpec, type HeatmapEvents } from "@airway/contract/query/heatmap";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Chart } from "../charts/Chart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { WhenVisible } from "../components/WhenVisible.tsx";
import { formatDateLabel } from "../lib/format.ts";
import { useFillHeight } from "../lib/useFillHeight.ts";
import {
  EVENT_LABELS,
  EVENT_RAMPS,
  HEATMAP_CHOICES,
  buildHeatmapCells,
  describeHeatmap,
  TOP_COUNT,
} from "./heatmap.ts";
import { TileHead } from "./TileHead.tsx";

// Each row is at least 4 px tall. The rows of a short grid stretch to fill the chart.
const ROW_HEIGHT = 4;
// The y axis labels about this many rows.
const ROW_LABELS = 4;
// Leaves room for the hour labels under the rows.
const AXIS_HEIGHT = 24;
// A night's tooltip shows a bare count, because the title row says "count per hour".
const COUNT = { unit: "", decimals: 0 };
const MEAN = { unit: "per night", decimals: 1 };

/**
 * Resolves to the heatmap tile's inputs.
 *
 * - `summary` is the result of `summary.range` for the page's range and step.
 * - `result` is what `query.tile` returns for `buildHeatmapSpec(events, getHeatmapRange(summary))`.
 * - `events` is the picked event type, and `onEventsChange` reports a new pick.
 */
type HeatmapTileProps = {
  summary: RangeSummary;
  result: QueryResult;
  events: HeatmapEvents;
  onEventsChange: (events: HeatmapEvents) => void;
};

/**
 * Renders the hour-of-night event heatmap in a card. The heatmap has one column per hour and one
 * row per night, week, or month, depending on `summary.step`. Each cell's color comes from the
 * picked type's ramp. In a night's row, the color shows the count of `events`, and in a week's or
 * month's row, it shows the mean count per night. The top row shows the title and the event-type
 * picker. A link can't contain a control, so only the chart is a link, and the picker is outside
 * it. The chart links to the explorer with the same spec, and the link's accessible name is the
 * text from `describeHeatmap`. A legend under the chart shows the ramp. When the result starts
 * after the page's range does, the top row says how many nights the heatmap shows.
 */
export function HeatmapTile({
  summary,
  result,
  events,
  onEventsChange,
}: HeatmapTileProps): React.JSX.Element {
  const pickerId = useId();
  const theme = useChartTheme();
  const grid = buildHeatmapCells(result, summary);
  const label = EVENT_LABELS[events];
  const ramp = theme.heatmap[EVENT_RAMPS[events]];
  const description = describeHeatmap(label, grid);
  // For a short range, the heatmap is as tall as a line tile's chart. In a window taller than the
  // page, it grows until the page ends at the bottom of the window.
  const [fill, height] = useFillHeight<HTMLDivElement>(
    Math.max(useChartHeight(), grid.rows.length * ROW_HEIGHT) + AXIS_HEIGHT,
  );
  const labelEvery = Math.ceil(grid.rows.length / ROW_LABELS);
  // The first week can start in an earlier calendar year than the page's range.
  const years = grid.rows.at(0)?.year !== grid.rows.at(-1)?.year;
  const nightly = summary.step === SummaryStep.Night;
  const capped = Temporal.PlainDate.compare(result.nights.from, summary.from) > 0;
  const rule = [
    nightly ? "count per hour" : "mean per night",
    ...(capped ? [`latest ${String(grid.rows.length)} nights`] : []),
  ].join(" · ");

  return (
    <Card className="gap-2" size="sm">
      <TileHead rule={rule} title="Events by hour of night">
        <div className="flex items-center gap-2">
          <Label className="font-normal whitespace-nowrap text-muted-foreground" htmlFor={pickerId}>
            Event type
          </Label>
          <Select<HeatmapEvents>
            // With `items`, the select's button shows each choice's label in place of its value.
            items={HEATMAP_CHOICES.map((choice) => ({
              value: choice,
              label: EVENT_LABELS[choice],
            }))}
            onValueChange={(picked) => {
              if (picked !== null) {
                onEventsChange(picked);
              }
            }}
            value={events}
          >
            <SelectTrigger id={pickerId} size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HEATMAP_CHOICES.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {EVENT_LABELS[choice]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </TileHead>
      <CardContent className="flex flex-col gap-2">
        <Link
          className="block rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          search={{ q: toCanonicalJson(buildHeatmapSpec(events, grid.range)) }}
          to="/explore"
        >
          <span className="sr-only">{description}</span>
          <div aria-hidden="true" ref={fill}>
            <WhenVisible height={height}>
              <Chart
                aria-label={description}
                height={height}
                option={{
                  yAxis: {
                    type: "category",
                    data: grid.rows.map(String),
                    inverse: true,
                    axisLabel: {
                      formatter: (start: string) =>
                        formatDateLabel(Temporal.PlainDate.from(start), years),
                      interval: (index: number) => index % labelEvery === 0,
                    },
                  },
                  // Colors each cell by its mean, the third value of a `HeatmapCell`. The ramp has a
                  // color for each whole number from 0 to `TOP_COUNT`. For a mean between two whole
                  // numbers, ECharts blends their two colors.
                  visualMap: {
                    type: "continuous",
                    show: false,
                    dimension: 2,
                    min: 0,
                    max: TOP_COUNT,
                    inRange: { color: ramp },
                  },
                }}
                series={[
                  { type: "heatmap", name: label, unit: nightly ? COUNT : MEAN, data: grid.cells },
                ]}
                x={{
                  kind: "hour",
                  hours: grid.hours,
                  step: summary.step,
                  buckets: grid.rows,
                }}
              />
            </WhenVisible>
          </div>
        </Link>
        <span aria-hidden="true" className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            0
            <span
              className="h-2 w-20"
              style={{ background: `linear-gradient(to right, ${ramp.join(", ")})` }}
            />
            {TOP_COUNT}+ events per hour
          </span>
          <span className="flex items-center gap-1">
            {/* The dashed box stands for a row with no data, which the chart leaves blank. */}
            <span className="h-2 w-4 border border-dashed border-muted-foreground" />
            no data
          </span>
        </span>
      </CardContent>
    </Card>
  );
}
