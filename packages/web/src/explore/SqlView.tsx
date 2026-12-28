import { useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "../components/EmptyState.tsx";
import { useCopyLink } from "../components/useCopyLink.ts";
import { CopyMessage } from "../components/CopyMessage.tsx";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import { buildSqlRunOptions } from "./queries.ts";
import { RunActions } from "./RunActions.tsx";
import { RunState } from "./RunState.tsx";
import { SqlResults } from "./SqlResults.tsx";
import { useLinkRun } from "./useLinkRun.ts";

/**
 * Resolves to the SQL statement that the view runs, which is the text that the short link stores,
 * or null on `/explore/sql`.
 */
type SqlViewProps = { statement: string | null };

/**
 * Renders the explorer's SQL view. The editor is a text area whose draft starts from `statement`.
 * The view runs `statement` through `sql.run` once and shows its result, or the "No results yet"
 * empty state when `statement` is null. While the draft differs from `statement`, the view shows
 * "Edited, not run yet" beside Run and draws the result at half opacity.
 *
 * Run and Shift+Enter run the draft:
 *
 * - With an unchanged draft, Run runs `statement` again and keeps the old result on screen until
 *   the new one arrives.
 * - With an edited draft, Run calls `sql.run` and then opens the short link that it returns. The
 *   text area is read-only until the link opens. When the run fails, the view shows the server's
 *   error beside Run and leaves the draft in the editor.
 * - With a blank draft, Run is disabled.
 *
 * "Copy short link" copies the short link of the statement that ran. The side panel lists the
 * query history.
 */
export function SqlView({ statement }: SqlViewProps): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const { message, copy } = useCopyLink();
  const editorId = useId();
  const [draft, setDraft] = useState(statement ?? "");
  const [panelOpen, setPanelOpen] = useState(false);
  const text = draft.trim();
  const edited = statement !== null && text !== statement;
  // Runs the link's statement, or reads its cached result. The query is disabled on a page without
  // a statement.
  const applied = useQuery(
    { ...buildSqlRunOptions(api, statement ?? ""), enabled: statement !== null },
    api.queryClient,
  );
  // `sql.run` returns the statement's short link, so Run calls `sql.run` first and then opens the
  // link.
  const next = useLinkRun(buildSqlRunOptions);
  const opening = next.status.kind === "running";
  const running = opening || applied.isFetching;
  // After a failed run, `applied.data` is still the result on screen, so "Copy short link" still
  // copies its link.
  const shortLink =
    !edited && applied.data !== undefined && !applied.isFetching ? applied.data.shortLink : null;
  const run = (): void => {
    if (text === "" || running) {
      return;
    }

    if (statement !== null && !edited) {
      void applied.refetch();

      return;
    }

    next.run(text);
  };

  return (
    <ExplorerLayout
      current="sql"
      actions={
        <>
          <RunActions
            canRun={text !== ""}
            edited={edited}
            onRun={run}
            status={applied.isFetching ? { kind: "running" } : next.status}
          />
          <CopyMessage message={message}>
            <Button
              disabled={shortLink === null}
              onClick={() => {
                if (shortLink !== null) {
                  copy(shortLink);
                }
              }}
              variant="outline"
            >
              Copy short link
            </Button>
          </CopyMessage>
        </>
      }
      editor={
        <Field className="py-3">
          <FieldLabel htmlFor={editorId}>SQL statement</FieldLabel>
          <Textarea
            aria-describedby={`${editorId}-description`}
            autoCorrect="off"
            className="min-h-40 resize-y font-mono"
            id={editorId}
            onChange={(event) => {
              next.clearError();
              setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.shiftKey) {
                event.preventDefault();
                run();
              }
            }}
            // The text area is read-only during a run, because opening the run's short link
            // replaces the draft.
            readOnly={opening}
            spellCheck="false"
            value={draft}
          />
          <FieldDescription id={`${editorId}-description`}>
            SQL returns values in stored units, such as leak in L/s. The builder shows leak in
            L/min.
          </FieldDescription>
        </Field>
      }
      onPanelOpenChange={setPanelOpen}
      panel={
        <>
          <h2 className="mb-2 font-medium">History</h2>
          <HistoryPanel />
        </>
      }
      panelLabel="History"
      panelOpen={panelOpen}
      results={
        statement === null ? (
          <EmptyState chart title="No results yet">
            Write a SQL statement, then press Run. A chart for each number column and the results
            table appear here.
          </EmptyState>
        ) : (
          // The result of the statement that ran fades while the draft differs from it.
          <div className={edited ? "opacity-50" : undefined}>
            <RunState
              noun="statement"
              onRetry={() => {
                void applied.refetch();
              }}
              run={applied}
            >
              {(result) => (
                <SqlResults
                  ranAt={Temporal.Instant.fromEpochMilliseconds(applied.dataUpdatedAt)}
                  result={result}
                />
              )}
            </RunState>
          </div>
        )
      }
    />
  );
}
