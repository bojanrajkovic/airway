import { simplifyCondition } from "@airway/contract/query/condition";
import { getLastNightKey } from "@airway/contract/api/last-night";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { toExploreUrl } from "@airway/contract/query/link";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useRouteContext } from "@tanstack/react-router";
import { useState } from "react";
import { useHomeZone } from "../lib/homeZone.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { Builder } from "./Builder.tsx";
import { createQuery } from "./draft.ts";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import { LinkMenu } from "./LinkMenu.tsx";
import { buildAllGroupsOptions, rerun, buildRunOptions } from "./queries.ts";
import { RowsPanel } from "./RowsPanel.tsx";
import { RunActions } from "./RunActions.tsx";
import { RunResults } from "./RunResults.tsx";
import type { Selection } from "./selection.ts";
import { SidePanel, type PanelTab } from "./SidePanel.tsx";
import { useLinkRun } from "./useLinkRun.ts";

/** Resolves to the query that the page runs, or null when the link has no query. */
type ExplorerPageProps = { spec: QuerySpec | null };

/**
 * Renders the explorer's builder view. The builder edits a draft that starts from `spec`, or from
 * `createQuery()` when `spec` is null. Run and Shift+Enter open `/explore` with the draft as `q`.
 * Run always calls `query.run`. On `/explore`, Run with an unchanged draft runs the query again and
 * keeps the old results on screen until the new ones arrive. While the draft differs from `spec`,
 * the page shows "Edited, not run yet" beside Run and draws the results at half opacity.
 *
 * The results area runs `spec` and shows its results, or shows the "No results yet" empty state
 * when there's no query. A click on a chart point or a table row selects a group and shows the
 * Rows tab. Below 1024 px, the selection also opens the side panel. The History tab lists the
 * queries that people and agents ran, newest first.
 */
export function ExplorerPage({ spec }: ExplorerPageProps): React.JSX.Element {
  const { api, status } = useRouteContext({ from: "__root__" });
  const navigate = useNavigate();
  const zone = useHomeZone();
  const pathname = useLocation({ select: (location) => location.pathname });
  const [draft, setDraft] = useState(spec ?? createQuery());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tab, setTab] = useState<PanelTab>("rows");
  const [panelOpen, setPanelOpen] = useState(false);
  const edited = spec !== null && toCanonicalJson(draft) !== toCanonicalJson(spec);
  // Reads the cached run that the results area shows. The query is disabled on a page without a
  // query.
  const applied = useQuery(
    { ...buildRunOptions(api, spec ?? draft), enabled: spec !== null },
    api.queryClient,
  );
  // The Link menu copies the links of the result on screen while no run is in progress. After a
  // failed run, `applied.data` is still the last result.
  const links =
    spec !== null && !edited && applied.data !== undefined && !applied.isFetching
      ? applied.data
      : null;
  // For a draft over the link limit, Run calls `query.run` first and then opens the short link from
  // the result.
  const longRun = useLinkRun(buildRunOptions);
  const run = (): void => {
    const tooLong = toExploreUrl(draft).kind === "too_long";

    if (longRun.status.kind === "running") {
      return;
    }

    // Removes repeated filters and the brackets that don't change which rows match. The canonical query
    // in the URL omits them too. When they're the only edit, Run doesn't change the URL. This page
    // then stays mounted, so the draft has to be updated here.
    if (draft.where !== undefined) {
      setDraft({ ...draft, where: simplifyCondition(draft.where) });
    }

    if (spec !== null && !edited && (pathname === "/explore" || tooLong)) {
      rerun(api, spec);

      return;
    }

    // Removes the "All groups" row that an earlier run cached, so the page loads the row again.
    // `longRun.run` removes the cached `query.run` result itself.
    api.queryClient.removeQueries({
      queryKey: buildAllGroupsOptions(api, draft).queryKey,
      exact: true,
    });

    if (tooLong) {
      longRun.run(draft);

      return;
    }

    api.queryClient.removeQueries({ queryKey: buildRunOptions(api, draft).queryKey, exact: true });
    void navigate({ to: "/explore", search: { q: toCanonicalJson(draft) } });
  };

  return (
    <ExplorerLayout
      current="builder"
      actions={
        <>
          <RunActions canRun edited={edited} onRun={run} status={longRun.status} />
          <LinkMenu links={links} />
        </>
      }
      editor={
        <Builder
          draft={draft}
          imported={status.nights}
          lastNight={getLastNightKey(Temporal.Now.instant(), zone)}
          onChange={(next) => {
            longRun.clearError();
            setDraft(next);
          }}
          onRun={run}
        />
      }
      onPanelOpenChange={setPanelOpen}
      panel={
        <SidePanel
          history={<HistoryPanel />}
          onTabChange={setTab}
          rows={
            spec === null || selection === null ? null : (
              // A new selection remounts the panel, which lists its first rows again.
              <RowsPanel
                key={`${String(selection.group.rank)} ${selection.bucket?.toString() ?? ""}`}
                selection={selection}
                spec={spec}
              />
            )
          }
          tab={tab}
        />
      }
      panelLabel="Rows and history"
      panelOpen={panelOpen}
      results={
        spec === null ? (
          <EmptyState chart title="No results yet">
            Choose a dataset, what to calculate, and which nights, then press Run. A chart for each
            calculation and the results table appear here.
          </EmptyState>
        ) : (
          // The results of the query that ran fade while the draft differs from it. They stay
          // clickable.
          <div className={edited ? "opacity-50" : undefined}>
            <RunResults
              onSelect={(next) => {
                setSelection(next);
                setTab("rows");
                setPanelOpen(true);
              }}
              selection={selection}
              spec={spec}
            />
          </div>
        )
      }
    />
  );
}
