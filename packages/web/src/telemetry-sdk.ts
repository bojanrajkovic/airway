import type { AnyValue } from "@opentelemetry/api";
import { DocumentLoadInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/document-load";
import { ErrorsInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/errors";
import { FetchInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/fetch";
import { LongAnimationFrameInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/long-animation-frame";
import { NavigationInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/navigation";
import { WebVitalsInstrumentation } from "@opentelemetry/browser-instrumentation/experimental/web-vitals";
import { startBrowserSdk } from "@opentelemetry/browser-sdk";

const URL_WITH_QUERY = /(https?:\/\/[^\s?#]*)[?#]\S*/gv;

/** Removes the query string and fragment from every URL in `value`, including nested values. */
function stripQueries(value: AnyValue): AnyValue {
  if (typeof value === "string") {
    return value.replaceAll(URL_WITH_QUERY, "$1");
  }

  if (Array.isArray(value)) {
    return value.map(stripQueries);
  }

  if (typeof value === "object" && value !== null && !(value instanceof Uint8Array)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, stripQueries(nested)]),
    );
  }

  return value;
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
    // Some instrumentations can't remove query strings, so these processors remove them from every
    // span and log before the export.
    traces: {
      exportConfig: { url: `${globalThis.location.origin}/v1/traces`, headers },
      processors: [
        {
          onStart: () => undefined,
          onEnding: (span) => {
            for (const [key, value] of Object.entries(span.attributes)) {
              if (typeof value === "string") {
                span.setAttribute(key, value.replaceAll(URL_WITH_QUERY, "$1"));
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
            for (const [key, value] of Object.entries(log.attributes)) {
              log.setAttribute(key, stripQueries(value));
            }

            log.setBody(stripQueries(log.body));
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
