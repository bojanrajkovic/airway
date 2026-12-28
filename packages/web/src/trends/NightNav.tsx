import type { SummaryRange } from "@airway/contract/api/summary";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { formatNightLabel } from "../lib/format.ts";
import { buildTrendsTarget, getDefaultRange, getRangeWith, type Imported } from "./params.ts";

const ARROW = cn(
  buttonVariants({ variant: "outline", size: "icon-sm" }),
  "aria-disabled:pointer-events-none aria-disabled:opacity-50",
);

/**
 * `night` is the night that the page shows, and `imported` has the first and last imported nights.
 * Every link keeps `events`. The arrows also keep `range` when it includes the night that they link
 * to.
 */
type NightNavProps = {
  night: Temporal.PlainDate;
  lastNight: Temporal.PlainDate;
  imported: Imported;
  range: SummaryRange;
  events: HeatmapEvents;
};

/**
 * Renders the dates of `night` between links to the previous and next nights. The links move one
 * calendar night at a time, from the first imported night to last night, and also open nights
 * without data. When `night` isn't last night, a third link opens last night with the default range.
 */
export function NightNav({
  night,
  lastNight,
  imported,
  range,
  events,
}: NightNavProps): React.JSX.Element {
  const isLastNight = night.equals(lastNight);
  const getTarget = (target: Temporal.PlainDate): ReturnType<typeof buildTrendsTarget> =>
    buildTrendsTarget({
      range: getRangeWith(target, range, imported.last),
      events,
      night: target.equals(lastNight) ? null : target,
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        {...getTarget(night.subtract({ days: 1 }))}
        aria-label="Previous night"
        className={ARROW}
        disabled={Temporal.PlainDate.compare(night, imported.first) <= 0}
      >
        <ChevronLeft />
      </Link>
      <h2 className="text-sm font-medium">
        {isLastNight ? "Last night · " : ""}
        {formatNightLabel(night, night.year !== lastNight.year)}
      </h2>
      <Link
        {...getTarget(night.add({ days: 1 }))}
        aria-label="Next night"
        className={ARROW}
        disabled={Temporal.PlainDate.compare(night, lastNight) >= 0}
      >
        <ChevronRight />
      </Link>
      {isLastNight ? null : (
        <Link
          {...buildTrendsTarget({ range: getDefaultRange(imported.last), events, night: null })}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          Back to last night
        </Link>
      )}
    </div>
  );
}
