import type { QueryResult } from "@airway/contract/api/query";
import type { NightRange } from "@airway/contract/api/summary";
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
import { formatShortNightLabel } from "../lib/format.ts";
import { useFillHeight } from "../lib/useFillHeight.ts";
import {
  EVENT_LABELS,
  EVENT_RAMPS,
  HEATMAP_CHOICES,
  buildHeatmapCells,
  describeHeatmap,
  TOP_BUCKET,
} from "./heatmap.ts";
import { TileHead } from "./TileHead.tsx";

// Each night is a 4 px row.
const ROW_HEIGHT = 4;
// The y axis labels about this many nights.
const NIGHT_LABELS = 4;
// Leaves room for the hour labels under the rows.
const AXIS_HEIGHT = 24;
// The tooltip shows a bare count, because the title row says "count per hour".
const COUNT = { unit: "", decimals: 0 };

/**
 * Resolves to the heatmap tile's inputs.
 *
 * - `range` is the page's range.
 * - `result` is what `query.tile` returns for `buildHeatmapSpec(events, getHeatmapRange(range))`.
 * - `importedNights` lists the nights in the range whose detail files airway imported.
 * - `events` is the picked event type, and `onEventsChange` reports a new pick.
 */
type HeatmapTileProps = {
  range: NightRange;
  result: QueryResult;
  importedNights: Temporal.PlainDate[];
  events: HeatmapEvents;
  onEventsChange: (events: HeatmapEvents) => void;
};

/**
 * Renders the hour-of-night event heatmap in a card, with one row per night and one column per
 * hour. Each cell's color comes from the picked type's ramp and shows the count of `events`. The
 * top row shows the title and the event-type picker. A link can't contain a control, so only the chart is a
 * link, and the picker is outside it. The chart links to the explorer with the same spec, and the
 * link's accessible name is the sentence from `describeHeatmap`. A legend under the chart shows
 * the ramp. When the result starts after the page's range does, the top row says how many nights the
 * heatmap shows.
 */
export function HeatmapTile({
  range,
  result,
  importedNights,
  events,
  onEventsChange,
}: HeatmapTileProps): React.JSX.Element {
  const pickerId = useId();
  const theme = useChartTheme();
  const grid = buildHeatmapCells(result, importedNights);
  const label = EVENT_LABELS[events];
  const ramp = theme.heatmap[EVENT_RAMPS[events]];
  const description = describeHeatmap(label, grid);
  // For a short range, the heatmap is as tall as a line tile's chart. In a window taller than the
  // page, it grows until the page ends at the bottom of the window.
  const [fill, height] = useFillHeight<HTMLDivElement>(
    Math.max(useChartHeight(), grid.nights.length * ROW_HEIGHT) + AXIS_HEIGHT,
  );
  const labelEvery = Math.ceil(grid.nights.length / NIGHT_LABELS);
  const capped = Temporal.PlainDate.compare(result.nights.from, range.from) > 0;
  const rule = capped
    ? `count per hour · latest ${String(grid.nights.length)} nights`
    : "count per hour";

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
          search={{ q: toCanonicalJson(buildHeatmapSpec(events, result.nights)) }}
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
                    data: grid.nights.map(String),
                    inverse: true,
                    axisLabel: {
                      formatter: (night: string) =>
                        formatShortNightLabel(Temporal.PlainDate.from(night)),
                      interval: (index: number) => index % labelEvery === 0,
                    },
                  },
                  // Colors each cell by its bucket, the fourth value of a `HeatmapCell`.
                  visualMap: {
                    type: "piecewise",
                    show: false,
                    dimension: 3,
                    pieces: ramp.map((color, value) => ({ value, color })),
                  },
                }}
                series={[{ type: "heatmap", name: label, unit: COUNT, data: grid.cells }]}
                x={{ kind: "hour", hours: grid.hours, nights: grid.nights }}
              />
            </WhenVisible>
          </div>
        </Link>
        <span aria-hidden="true" className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            0
            <svg className="h-2 w-20" viewBox={`0 0 ${String(ramp.length * 18)} 10`}>
              {ramp.map((color, index) => (
                <rect fill={color} height="10" key={color} width="16" x={index * 18} />
              ))}
            </svg>
            {TOP_BUCKET}+ events per hour
          </span>
          <span className="flex items-center gap-1">
            {/* The dashed box stands for a night with no data, which the chart leaves blank. */}
            <span className="h-2 w-4 border border-dashed border-muted-foreground" />
            no data
          </span>
        </span>
      </CardContent>
    </Card>
  );
}
