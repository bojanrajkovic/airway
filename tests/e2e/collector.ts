import { once } from "node:events";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { z } from "zod";

const Attributes = z
  .array(z.object({ key: z.string(), value: z.object({ stringValue: z.string().optional() }) }))
  .default([])
  .transform((attributes) =>
    Object.fromEntries(attributes.map(({ key, value }) => [key, value.stringValue])),
  );

const Resource = z.object({ attributes: Attributes });

const Span = z.object({
  name: z.string(),
  traceId: z.string(),
  spanId: z.string(),
  parentSpanId: z.string().optional(),
});

const Log = z.object({ eventName: z.string().optional(), attributes: Attributes });

const Traces = z.object({
  resourceSpans: z.array(
    z.object({ resource: Resource, scopeSpans: z.array(z.object({ spans: z.array(Span) })) }),
  ),
});

const Logs = z.object({
  resourceLogs: z.array(
    z.object({ resource: Resource, scopeLogs: z.array(z.object({ logRecords: z.array(Log) })) }),
  ),
});

/** The spans and logs that the collector has received. `service` is the sender's `service.name`. */
export type Received = {
  spans: (z.infer<typeof Span> & { service: string | undefined })[];
  logs: (z.infer<typeof Log> & { service: string | undefined })[];
};

type Collector = AsyncDisposable & { url: string };

/**
 * Starts an OTLP collector on a free port for the tests. The collector accepts only JSON. The tests
 * run in another process, so they call `GET /`, which returns every span and log that the collector
 * has received.
 */
export async function startCollector(): Promise<Collector> {
  const received: Received = { spans: [], logs: [] };

  const receive = (path: string | undefined, body: unknown): void => {
    if (path === "/v1/traces") {
      for (const { resource, scopeSpans } of Traces.parse(body).resourceSpans) {
        const service = resource.attributes["service.name"];
        received.spans.push(
          ...scopeSpans.flatMap(({ spans }) => spans.map((span) => ({ ...span, service }))),
        );
      }
    } else if (path === "/v1/logs") {
      for (const { resource, scopeLogs } of Logs.parse(body).resourceLogs) {
        const service = resource.attributes["service.name"];
        received.logs.push(
          ...scopeLogs.flatMap(({ logRecords }) => logRecords.map((log) => ({ ...log, service }))),
        );
      }
    }
  };

  const server = createServer((request, response) => {
    const respond = async (): Promise<void> => {
      if (request.method === "POST") {
        receive(request.url, await json(request));
      }

      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(request.method === "POST" ? {} : received));
    };

    respond().catch((error: unknown) => {
      response.writeHead(400).end(String(error));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("The collector isn't listening on a TCP port.");
  }

  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    [Symbol.asyncDispose]: async () => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
