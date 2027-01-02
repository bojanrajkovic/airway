import { isNotFound } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

/** Renders the app into `root`. */
export function start(root: HTMLElement): void {
  createRoot(root, {
    // The router catches a page's error and shows it. `reportError` logs the error to the console
    // and fires the `error` event, which telemetry records. React also passes the router's not-found
    // objects here, and they aren't failures.
    onCaughtError: (error, { componentStack }) => {
      if (!isNotFound(error)) {
        reportError(error);
        console.error(componentStack);
      }
    },
  }).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
