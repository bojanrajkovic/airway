import { DocumentLoadInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/document-load";
import { ErrorsInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/errors";
import { FetchInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/fetch";
import { LongAnimationFrameInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/long-animation-frame";
import { NavigationInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/navigation";
import { WebVitalsInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/web-vitals";
import { startBrowserSdk } from "@opentelemetry/browser-sdk";

// The attributes that hold the address of a page or a request.
const URL_ATTRIBUTES = ["url.full", "browser.web_vital.navigation_url"];

function stripQuery(url: string): string {
  const { origin, pathname } = new URL(url);

  return `${origin}${pathname}`;
}

const resolved = async (): Promise<void> => {
  await Promise.resolve();
};

/**
 * Starts the OpenTelemetry SDK. It wraps `globalThis.fetch` and posts OTLP to airway's server, which
 * forwards it to the collector.
 */
export function startSdk(): void {
  // When the sign-in has expired, this header makes the identity proxy respond with 401 instead of a
  // redirect to the sign-in page.
  const headers = { accept: "application/json" };

  startBrowserSdk({
    serviceName: "airway-web",
    // The page-load instrumentation has no option to remove query strings, so these processors remove
    // them for every instrumentation.
    traces: {
      exportConfig: { url: `${globalThis.location.origin}/v1/traces`, headers },
      processors: [
        {
          onStart: () => undefined,
          onEnding: (span) => {
            for (const key of URL_ATTRIBUTES) {
              const url = span.attributes[key];

              if (typeof url === "string") {
                span.setAttribute(key, stripQuery(url));
              }
            }
          },
          onEnd: () => undefined,
          forceFlush: resolved,
          shutdown: resolved,
        },
      ],
    },
    logs: {
      exportConfig: { url: `${globalThis.location.origin}/v1/logs`, headers },
      processors: [
        {
          onEmit: (log) => {
            for (const key of URL_ATTRIBUTES) {
              const url = log.attributes[key];

              if (typeof url === "string") {
                log.setAttribute(key, stripQuery(url));
              }
            }

            log.setAttribute("url.path", globalThis.location.pathname);
          },
          forceFlush: resolved,
          shutdown: resolved,
        },
      ],
    },
    instrumentations: [
      new DocumentLoadInstrumentation(),
      new FetchInstrumentation(),
      new WebVitalsInstrumentation({ includeAttribution: true, reportSoftNavs: true }),
      new ErrorsInstrumentation(),
      new NavigationInstrumentation(),
      new LongAnimationFrameInstrumentation(),
    ],
  });
}
