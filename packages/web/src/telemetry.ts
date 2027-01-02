import {
  type Context,
  context,
  propagation,
  ROOT_CONTEXT,
  type Span,
  trace,
} from "@opentelemetry/api";
import type { AnyRouter } from "@tanstack/react-router";

// This module calls only the OpenTelemetry API, whose functions do nothing until the SDK starts.

/** The trace context of the page that's open. API calls are children of its span. */
let page: Context = ROOT_CONTEXT;

/**
 * Downloads and starts the OpenTelemetry SDK if the page has a `<meta name="traceparent">` tag. Call
 * this before the app's modules load.
 */
export async function startTelemetry(): Promise<void> {
  const tag = document.querySelector<HTMLMetaElement>('meta[name="traceparent"]');

  if (tag === null) {
    return;
  }

  const { startSdk } = await import("./telemetry-sdk.ts");
  startSdk();
  page = propagation.extract(ROOT_CONTEXT, { traceparent: tag.content });
}

/** Calls the browser's `fetch`, and makes the request's span a child of the open page's span. */
export const fetchInPage: typeof globalThis.fetch = async (input, init) =>
  await context.with(page, async () => await globalThis.fetch(input, init));

/**
 * Records a span for each page that `router` opens. The span starts with the navigation and ends when
 * the page's data has loaded. The first page's span joins the trace of the request for the HTML, and
 * each later page starts a new trace. A navigation within the same route, such as a new date range on
 * the trends page, continues the page's trace.
 */
export function tracePages(router: AnyRouter): void {
  const getRoute = (pathname: string): string => {
    const [, , route] = router.getMatchedRoutes(pathname);

    return route === undefined ? "(not found)" : String(route.fullPath);
  };

  let open: string | null = null;
  let loading: Span | null = null;

  router.subscribe("onBeforeLoad", ({ toLocation }) => {
    // A redirect starts another load before the first one resolves, and both belong to one page.
    // shortcut: someone who opens another page before this one loads gets one span for both. Tell
    // the two apart if those spans turn out to mislead.
    if (loading !== null || getRoute(toLocation.pathname) === open) {
      return;
    }

    const parent = open === null ? page : ROOT_CONTEXT;
    loading = trace.getTracer("airway-web").startSpan("page", {}, parent);
    page = trace.setSpan(ROOT_CONTEXT, loading);
  });

  router.subscribe("onResolved", ({ toLocation }) => {
    open = getRoute(toLocation.pathname);
    loading?.updateName(`page ${open}`);
    loading?.end();
    loading = null;
  });
}
