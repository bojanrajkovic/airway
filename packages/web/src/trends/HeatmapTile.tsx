import type { QueryResult } from "@airway/contract/api/query";
import type { NightRange } from "@airway/contract/api/summary";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { buildHeatmapSpec, type HeatmapEvents } from "@airway/contract/query/heatmap";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { VisuallyHidden } from "react-aria-components/VisuallyHidden";
import { Chart } from "../charts/Chart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { formatShortNightLabel } from "../lib/format.ts";
import { useFillHeight } from "../lib/useFillHeight.ts";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { WhenVisible } from "../ui/WhenVisible.tsx";
import {
  EVENT_LABELS,
  EVENT_RAMPS,
  HEATMAP_CHOICES,
  buildHeatmapCells,
  describeHeatmap,
  TOP_BUCKET,
} from "./heatmap.ts";
import styles from "./HeatmapTile.module.css";
import tileStyles from "./Tile.module.css";
import { TileHead } from "./TileHead.tsx";

// The mockups draw each night as a 4 px row.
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
 * Renders the hour-of-night event heatmap, with one row per night and one column per hour. Each
 * cell's color comes from the picked type's ramp and shows the count of `events`. The top row
 * shows the title and the event-type picker. A link can't contain a control, so only the chart is a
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
    <div className={clsx(tileStyles.section, styles.section)}>
      <TileHead rule={rule} title="Events by hour of night">
        <Select
          // A custom className replaces React Aria's default class, so the function adds the default class back.
          className={({ defaultClassName }) => `${defaultClassName ?? ""} ${styles.picker}`}
          label="Event type"
          onChange={(key) => {
            const picked = HEATMAP_CHOICES.find((choice) => choice === key);

            if (picked !== undefined) {
              onEventsChange(picked);
            }
          }}
          value={events}
        >
          {HEATMAP_CHOICES.map((choice) => (
            <SelectItem id={choice} key={choice}>
              {EVENT_LABELS[choice]}
            </SelectItem>
          ))}
        </Select>
      </TileHead>
      <Link
        className={styles.link}
        search={{ q: toCanonicalJson(buildHeatmapSpec(events, result.nights)) }}
        to="/explore"
      >
        <VisuallyHidden elementType="span">{description}</VisuallyHidden>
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
      <span aria-hidden="true" className={tileStyles.legend}>
        <span className={styles.ramp}>
          0
          <svg className={styles.swatches} viewBox={`0 0 ${String(ramp.length * 18)} 10`}>
            {ramp.map((color, index) => (
              <rect fill={color} height="10" key={color} width="16" x={index * 18} />
            ))}
          </svg>
          {TOP_BUCKET}+ events per hour
        </span>
        <span className={tileStyles.key}>
          <span className={styles.empty} />
          no data
        </span>
      </span>
    </div>
  );
}
