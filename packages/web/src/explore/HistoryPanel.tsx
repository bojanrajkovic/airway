import { useInfiniteQuery } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { History } from "./History.tsx";
import styles from "./History.module.css";
import { errorText, historyOptions } from "./queries.ts";

/**
 * Loads the query history through `history.list` and renders it. The "Older runs" button loads
 * the next 20 runs. Selecting a run opens its short link, `/s/<code>`.
 */
export function HistoryPanel(): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const navigate = useNavigate();
  const history = useInfiniteQuery(historyOptions(api), api.queryClient);

  if (history.data === undefined) {
    return history.isError ? (
      <p className={styles.intro} role="alert">
        The history didn’t load: {errorText(history.error)}
      </p>
    ) : (
      <p aria-busy="true" aria-live="polite" className={styles.intro}>
        Loading the history…
      </p>
    );
  }

  return (
    <>
      <History
        entries={history.data.pages.flatMap(({ entries }) => entries)}
        loadingOlder={history.isFetchingNextPage}
        onOlder={
          history.hasNextPage
            ? () => {
                void history.fetchNextPage();
              }
            : null
        }
        onOpen={(code) => {
          void navigate({ to: "/s/$code", params: { code } });
        }}
      />
      {history.isFetchNextPageError ? (
        <p className={styles.intro} role="alert">
          The older runs didn’t load: {errorText(history.error)}
        </p>
      ) : null}
    </>
  );
}
