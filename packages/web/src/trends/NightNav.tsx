import type { SummaryRange } from "@airway/contract/api/summary";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { Api } from "../api/trpc.ts";
import { NightPicker } from "./NightPicker.tsx";
import { buildTrendsTarget, getDefaultRange, getRangeWith, type Imported } from "./params.ts";

const ARROW = cn(
  buttonVariants({ variant: "outline", size: "icon-sm" }),
  "aria-disabled:pointer-events-none aria-disabled:opacity-50",
);

/**
 * `night` is the night that the page shows, and `imported` has the first and last imported nights.
 * The links and the calendar open the page with the same `events`. The arrows and the calendar also
 * use the same `range` when `range` includes the new night.
 */
type NightNavProps = {
  api: Api;
  night: Temporal.PlainDate;
  lastNight: Temporal.PlainDate;
  imported: Imported;
  range: SummaryRange;
  events: HeatmapEvents;
};

/**
 * Renders the calendar button for `night` between links to the previous and next nights. The links
 * move one calendar night at a time, from the first imported night to last night, and also open
 * nights without data. When `night` isn't last night, a third link opens last night with the
 * default range.
 */
export function NightNav({
  api,
  night,
  lastNight,
  imported,
  range,
  events,
}: NightNavProps): React.JSX.Element {
  const navigate = useNavigate();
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
      <h2>
        <NightPicker
          api={api}
          first={imported.first}
          lastNight={lastNight}
          night={night}
          onPick={(picked) => {
            void navigate(getTarget(picked));
          }}
        />
      </h2>
      <Link
        {...getTarget(night.add({ days: 1 }))}
        aria-label="Next night"
        className={ARROW}
        disabled={Temporal.PlainDate.compare(night, lastNight) >= 0}
      >
        <ChevronRight />
      </Link>
      {night.equals(lastNight) ? null : (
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
