/** Resolves to the fields that each kind of page error has, keyed by kind. */
type PageErrorFields = {
  "no-access": object;
  "not-found": { path: string };
  failure: { detail: string };
};

/** Resolves to a kind of error that a page can show. */
export type PageErrorKind = keyof PageErrorFields;

/**
 * Resolves to an error that a page can show in place of its content. `no-access` means the server
 * responded with 403 for the account. `not-found` includes the path that the router couldn't match.
 * `failure` includes the error's raw text.
 */
export type PageError<K extends PageErrorKind = PageErrorKind> = {
  [P in K]: { kind: P } & PageErrorFields[P];
}[K];

/** Resolves to the title and message of an error panel. */
export type PanelText = { title: string; message: React.ReactNode };

// TypeScript requires an entry for every kind, so a new kind needs text before the code compiles.
const PANEL_TEXT: { [K in PageErrorKind]: (error: PageError<K>) => PanelText } = {
  "no-access": () => ({
    title: "No access",
    message: "Your account can’t open airway. Ask the person who runs it to add you.",
  }),
  "not-found": ({ path }) => ({
    title: "Page not found",
    message: (
      <>
        Nothing is at <code>{path}</code>.
      </>
    ),
  }),
  failure: () => ({ title: "Couldn’t load this page", message: "The server sent this error:" }),
};

/** Returns the title and message that the panel for `error` shows. */
export function panelText<K extends PageErrorKind>(error: PageError<K>): PanelText {
  return PANEL_TEXT[error.kind](error);
}

/**
 * Converts the value a route threw into a page error. An object whose `status` is the number 403
 * becomes `no-access`, and anything else becomes a `failure` with the error's text.
 */
export function toPageError(error: unknown): PageError<"no-access" | "failure"> {
  const forbidden =
    typeof error === "object" && error !== null && "status" in error && error.status === 403;

  return forbidden ? { kind: "no-access" } : { kind: "failure", detail: describe(error) };
}

/** Returns `Name: message` for an error, followed by one `cause:` line for each cause. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const head = `${error.name}: ${error.message}`;

  return error.cause === undefined ? head : `${head}\ncause: ${describe(error.cause)}`;
}
