import type { HistoryEntryView } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemHeader } from "@/components/ui/item";
import { formatCell, formatNumber } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { summarizeSpec } from "./labels.ts";

/**
 * Resolves to the runs that the list shows, newest first, and the function that opens a run's short
 * link. `onOlder` loads the next page and is null when the list already shows the oldest run.
 * `loadingOlder` is true while the next page loads.
 */
export type HistoryProps = {
  entries: HistoryEntryView[];
  onOpen: (code: string) => void;
  onOlder: (() => void) | null;
  loadingOlder: boolean;
};

/** Returns `summarizeSpec` of a builder query, or the first line of a SQL statement. */
const summaryOf = ({ target }: HistoryEntryView, zone: string): string =>
  target.kind === ShortLinkKind.Spec
    ? summarizeSpec(target.spec, zone)
    : (target.text.trim().split("\n")[0] ?? "");

/**
 * Renders the query history: who ran each query and when, whether it came from the builder or SQL,
 * a summary, the row count, and the short link. Each run's summary is a button that calls `onOpen`
 * with the run's code, and a click anywhere on the run presses it. An "Older runs" button under
 * the list calls `onOlder`.
 */
export function History({
  entries,
  onOpen,
  onOlder,
  loadingOlder,
}: HistoryProps): React.JSX.Element {
  const zone = useHomeZone();

  return (
    <div className="flex min-w-0 flex-col items-start gap-2 *:max-w-full">
      <p className="text-xs text-muted-foreground">
        Runs by people and agents, newest first. Select a run to open its query.
      </p>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nobody has run a query yet.</p>
      ) : (
        <ul aria-label="Query history" className="flex w-full flex-col gap-1">
          {entries.map((entry) => (
            <Item
              // `relative` makes the run the box that its button covers.
              className="relative hover:bg-muted"
              key={entry.id}
              render={<li />}
              size="xs"
            >
              <ItemHeader>
                <span>
                  <span className="font-medium">{formatAuthorLabel(entry.author)}</span>{" "}
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatCell(entry.ranAt, undefined, zone)}
                  </span>
                </span>
                <Badge variant="outline">
                  {entry.target.kind === ShortLinkKind.Spec ? "Builder" : "SQL"}
                </Badge>
              </ItemHeader>
              <ItemContent>
                <button
                  className={cn(
                    "cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-3 focus-visible:after:ring-ring/50",
                    entry.target.kind === ShortLinkKind.Sql && "font-mono text-xs wrap-anywhere",
                  )}
                  onClick={() => {
                    onOpen(entry.shortCode);
                  }}
                  type="button"
                >
                  {summaryOf(entry, zone)}
                </button>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatNumber(entry.rowCount, 0)} {entry.rowCount === 1 ? "row" : "rows"} ·{" "}
                  <span className="font-mono">/s/{entry.shortCode}</span>
                  {entry.truncated ? (
                    <>
                      {" · "}
                      <span className="font-medium text-foreground">truncated</span>
                    </>
                  ) : null}
                </span>
              </ItemContent>
            </Item>
          ))}
        </ul>
      )}
      {onOlder === null ? null : (
        <Button disabled={loadingOlder} onClick={onOlder} variant="outline">
          {loadingOlder ? "Loading older runs…" : "Older runs"}
        </Button>
      )}
    </div>
  );
}
