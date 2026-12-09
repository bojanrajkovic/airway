import { lastNightKey } from "@airway/contract/api/last-night";
import { canonicalJson } from "@airway/contract/query/canonical";
import { toExploreUrl } from "@airway/contract/query/link";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useRouteContext } from "@tanstack/react-router";
import { useState } from "react";
import { useHomeZone } from "../lib/homeZone.tsx";
import { EmptyState } from "../ui/EmptyState.tsx";
import { Builder } from "./Builder.tsx";
import { newQuery } from "./draft.ts";
import styles from "./ExplorerPage.module.css";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import { LinkMenu } from "./LinkMenu.tsx";
import { allGroupsOptions, runOptions } from "./queries.ts";
import { RowsPanel } from "./RowsPanel.tsx";
import { RunActions } from "./RunActions.tsx";
import { RunResults } from "./RunResults.tsx";
import type { Selection } from "./selection.ts";
import { SidePanel, type PanelTab } from "./SidePanel.tsx";
import { useLinkRun } from "./useLinkRun.ts";

/** Resolves to the query that the page runs, or null when the link has no query. */
export type ExplorerPageProps = { spec: QuerySpec | null };

/**
 * Renders the explorer's builder view. The builder edits a draft that starts from `spec`, or from
 * `newQuery()` when `spec` is null. Run and Shift+Enter open `/explore` with the draft as `q`. Run
 * always calls `query.run`. On `/explore`, Run with an unchanged draft runs the query again and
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
  const [draft, setDraft] = useState(spec ?? newQuery());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tab, setTab] = useState<PanelTab>("rows");
  const [panelOpen, setPanelOpen] = useState(false);
  const edited = spec !== null && canonicalJson(draft) !== canonicalJson(spec);
  // Reads the cached run that the results area shows. The query is disabled on a page without a
  // query.
  const applied = useQuery(
    { ...runOptions(api, spec ?? draft), enabled: spec !== null },
    api.queryClient,
  );
  // The Link menu copies the links of the result on screen, once its run has finished. After a
  // failed run, `applied.data` is still the last result.
  const links =
    spec !== null && !edited && applied.data !== undefined && !applied.isFetching
      ? applied.data
      : null;
  // For a draft over the link limit, Run calls `query.run` first and then opens the short link from
  // the result. A run that ends after the user leaves the page doesn't open the link.
  const longRun = useLinkRun(runOptions);
  const run = (): void => {
    const tooLong = toExploreUrl(draft).match(
      () => false,
      () => true,
    );

    if (longRun.status.kind === "running") {
      return;
    }

    // refetchQueries keeps the cached result on screen until the new run returns.
    if (spec !== null && !edited && (pathname === "/explore" || tooLong)) {
      void api.queryClient.refetchQueries({
        queryKey: runOptions(api, spec).queryKey,
        exact: true,
      });
      void api.queryClient.refetchQueries({
        queryKey: allGroupsOptions(api, spec).queryKey,
        exact: true,
      });

      return;
    }

    // Otherwise the page would show results cached earlier in the session and skip the server.
    // `longRun.run` removes the cached `query.run` result itself.
    api.queryClient.removeQueries({ queryKey: allGroupsOptions(api, draft).queryKey, exact: true });

    if (tooLong) {
      longRun.run(draft);

      return;
    }

    api.queryClient.removeQueries({ queryKey: runOptions(api, draft).queryKey, exact: true });
    void navigate({ to: "/explore", search: { q: canonicalJson(draft) } });
  };

  return (
    <ExplorerLayout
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
          lastNight={lastNightKey(Temporal.Now.instant(), zone)}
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
          <EmptyState title="No results yet">
            Choose a dataset, what to calculate, and which nights, then press Run. A chart for each
            calculation and the results table appear here.
          </EmptyState>
        ) : (
          <div className={edited ? styles.edited : undefined}>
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
