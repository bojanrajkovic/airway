import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "../ui/aria/Button.tsx";
import { TextArea } from "../ui/aria/TextField.tsx";
import { EmptyState } from "../ui/EmptyState.tsx";
import { useCopyLink } from "../ui/useCopyLink.ts";
import pageStyles from "./ExplorerPage.module.css";
import { ExplorerLayout } from "./ExplorerLayout.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import linkStyles from "./LinkMenu.module.css";
import { errorText, linkCode, sqlRunOptions } from "./queries.ts";
import { RunActions } from "./RunActions.tsx";
import runStyles from "./RunResults.module.css";
import { SqlResults } from "./SqlResults.tsx";
import styles from "./SqlView.module.css";

/**
 * Resolves to the SQL statement that the view runs, which is the text that the short link stores,
 * or null on `/explore/sql`.
 */
export type SqlViewProps = { statement: string | null };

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
 *   text area is read-only until the run ends. When the run fails, the view shows the server's
 *   error beside Run and leaves the draft in the editor.
 * - With a blank draft, Run is disabled.
 *
 * "Copy short link" copies the short link of the statement that ran. The side panel lists the
 * query history.
 */
export function SqlView({ statement }: SqlViewProps): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const navigate = useNavigate();
  const { message, copy } = useCopyLink();
  const [draft, setDraft] = useState(statement ?? "");
  const [panelOpen, setPanelOpen] = useState(false);
  const text = draft.trim();
  const edited = statement !== null && text !== statement;
  // Runs the link's statement, or reads its cached result. The query is disabled on a page without
  // a statement.
  const applied = useQuery(
    { ...sqlRunOptions(api, statement ?? ""), enabled: statement !== null },
    api.queryClient,
  );
  // `sql.run` returns the statement's short link, so Run calls `sql.run` first and then opens the
  // link.
  const next = useMutation(
    { mutationFn: async (sql: string) => await api.queryClient.query(sqlRunOptions(api, sql)) },
    api.queryClient,
  );
  const running = next.isPending || applied.isFetching;
  const shortLink =
    !edited && applied.isSuccess && !applied.isFetching ? applied.data.shortLink : null;
  const run = (): void => {
    if (text === "" || running) {
      return;
    }

    if (statement !== null && !edited) {
      void applied.refetch();

      return;
    }

    // Removes the result that an earlier run cached, so the mutation calls `sql.run` again.
    api.queryClient.removeQueries({ queryKey: sqlRunOptions(api, text).queryKey, exact: true });
    // React Query calls this `onSuccess` only while the view is mounted, so a run that ends after
    // the user leaves the page doesn't open its short link.
    next.mutate(text, {
      onSuccess: ({ shortLink }) => {
        void navigate({ to: "/s/$code", params: { code: linkCode(shortLink) } });
      },
    });
  };

  return (
    <ExplorerLayout
      actions={
        <>
          <RunActions
            canRun={text !== ""}
            edited={edited}
            onRun={run}
            status={
              running
                ? { kind: "running" }
                : next.isError
                  ? { kind: "failed", message: errorText(next.error) }
                  : { kind: "idle" }
            }
          />
          <span className={linkStyles.menu}>
            <Button
              isDisabled={shortLink === null}
              onPress={() => {
                if (shortLink !== null) {
                  copy(shortLink);
                }
              }}
              variant="secondary"
            >
              Copy short link
            </Button>
            {message === null ? null : <span className={linkStyles.message}>{message}</span>}
          </span>
        </>
      }
      editor={
        <div className={styles.editor}>
          <TextArea
            autoCorrect="off"
            description="SQL returns values in stored units, such as leak in L/s. The builder shows leak in L/min."
            // The text area is read-only during a run, because opening the run's short link
            // replaces the draft.
            isReadOnly={next.isPending}
            label="SQL statement"
            onChange={(value) => {
              next.reset();
              setDraft(value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.shiftKey) {
                event.preventDefault();
                run();
              }
            }}
            spellCheck="false"
            value={draft}
          />
        </div>
      }
      onPanelOpenChange={setPanelOpen}
      panel={
        <>
          <h2 className={styles.panelTitle}>History</h2>
          <HistoryPanel />
        </>
      }
      panelLabel="History"
      panelOpen={panelOpen}
      results={
        statement === null ? (
          <EmptyState title="No results yet">
            Write a SQL statement, then press Run. A chart for each number column and the results
            table appear here.
          </EmptyState>
        ) : applied.isPending ? (
          <p aria-busy="true" aria-live="polite" className={runStyles.running}>
            Running the statement…
          </p>
        ) : applied.isError ? (
          <div className={runStyles.error} role="alert">
            <h2 className={runStyles.title}>Couldn’t run the statement</h2>
            <p className={runStyles.message}>The server sent this error:</p>
            <pre className={runStyles.detail}>{errorText(applied.error)}</pre>
            <Button
              onPress={() => {
                void applied.refetch();
              }}
              variant="secondary"
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className={edited ? pageStyles.edited : undefined}>
            <SqlResults
              ranAt={Temporal.Instant.fromEpochMilliseconds(applied.dataUpdatedAt)}
              result={applied.data}
            />
          </div>
        )
      }
    />
  );
}
