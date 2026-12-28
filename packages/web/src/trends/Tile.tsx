import { toCanonicalJson } from "@airway/contract/query/canonical";
import type { QuerySpec } from "@airway/contract/query/spec";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Card, CardContent } from "@/components/ui/card";
import type { TimeAxis } from "../charts/axes.ts";
import { Chart, type Series } from "../charts/Chart.tsx";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { WhenVisible } from "../components/WhenVisible.tsx";
import type { MeasureParts } from "./series.ts";
import { TileHead } from "./TileHead.tsx";

/**
 * Resolves to one legend entry, which has a label and a solid or dashed swatch. A dashed swatch marks
 * the chart's second series.
 */
type LegendKey = { label: string; dashed: boolean };

/**
 * Resolves to a tile's text, link, and chart.
 *
 * - `rule` is the combining-rule label, or null at the night step.
 * - `sample` is the dashed line's latest value, or null when the chart has one line.
 * - `description` summarizes the chart for screen readers.
 * - `spec` is the builder spec that the tile opens in the explorer.
 * - `x` is the chart's axis.
 * - `series` lists the chart's lines.
 * - When `fitAxis` is true, the y axis covers only the chart's values. When it's false, the axis
 *   starts at 0.
 */
type TileProps = {
  title: string;
  rule: string | null;
  latest: MeasureParts;
  sample: string | null;
  description: string;
  spec: QuerySpec;
  legend: LegendKey[];
  x: TimeAxis;
  series: Series[];
  fitAxis: boolean;
};

/**
 * Renders one trends tile as a card inside a single link. The card contains the title, the
 * combining-rule label, the latest value with its unit, the chart, and the legend. The link's accessible name is its visible text
 * followed by `description`, which screen readers read in place of the chart and the legend. The
 * chart renders once the tile nears the viewport.
 */
export function Tile({
  title,
  rule,
  latest,
  sample,
  description,
  spec,
  legend,
  x,
  series,
  fitAxis,
}: TileProps): React.JSX.Element {
  const height = useChartHeight();

  return (
    <Link
      className="group/tile block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      search={{ q: toCanonicalJson(spec) }}
      to="/explore"
    >
      <Card
        className="h-full gap-2 transition-shadow group-hover/tile:ring-foreground/25"
        size="sm"
      >
        <TileHead rule={rule} title={title}>
          <span className="whitespace-nowrap tabular-nums">
            <span className="font-medium">{latest.value}</span>
            {sample === null ? null : <span className="text-series-2"> {sample}</span>}
            {latest.unit === "" ? null : (
              <span className="text-muted-foreground"> {latest.unit}</span>
            )}
          </span>
        </TileHead>
        <span className="sr-only">{description}</span>
        <CardContent aria-hidden="true" className="flex flex-col gap-2">
          <WhenVisible height={height}>
            <Chart
              aria-label={description}
              height={height}
              option={{ yAxis: { type: "value", splitNumber: 2, scale: fitAxis } }}
              series={series}
              x={x}
            />
          </WhenVisible>
          {legend.length === 0 ? null : (
            <span className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              {legend.map(({ label: key, dashed }) => (
                <span className="flex items-center gap-1" key={key}>
                  <svg
                    className={cn(
                      "h-2 w-4 stroke-[1.4]",
                      dashed ? "stroke-series-2 [stroke-dasharray:4_3]" : "stroke-series-1",
                    )}
                    viewBox="0 0 16 6"
                  >
                    <line x1="0" x2="16" y1="3" y2="3" />
                  </svg>
                  {key}
                </span>
              ))}
            </span>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}
