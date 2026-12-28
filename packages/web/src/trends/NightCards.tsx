import type { EmptyNight, MissingNight, NightSummary } from "@airway/contract/api/summary";
import { Card, CardContent } from "@/components/ui/card";
import { formatInstant } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { NightFigures } from "./NightFigures.tsx";

/** Returns the message for a night without figures. `zone` is the home time zone. */
function getMessage(summary: MissingNight | EmptyNight, zone: string): string {
  switch (summary.status) {
    case "pending": {
      return "Last night’s data hasn’t arrived yet.";
    }

    case "missing": {
      return `Last night’s data didn’t arrive by ${formatInstant(summary.deadline, zone)}.`;
    }

    case "unused": {
      return "The machine recorded no use on this night.";
    }

    case "none": {
      return "airway has no data for this night.";
    }
  }
}

/**
 * Renders a night's AHI, usage, leak P95, and pressure P95 on four cards. `summary` is the result
 * of `summary.night` for the night. If the night has no figures, one message card replaces the
 * four cards.
 */
export function NightCards({ summary }: { summary: NightSummary }): React.JSX.Element {
  const zone = useHomeZone();

  return (
    <section aria-label="Night figures" className="flex flex-col gap-3">
      {summary.status === "recorded" ? (
        <NightFigures summary={summary} />
      ) : (
        // On screens at least 1024 px wide, the message card is as tall as the four cards and their
        // caption.
        <Card className="items-center justify-center lg:min-h-42">
          <CardContent>{getMessage(summary, zone)}</CardContent>
        </Card>
      )}
    </section>
  );
}
