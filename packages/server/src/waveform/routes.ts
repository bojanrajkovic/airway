import type { Channel } from "@airway/contract/author";
import { PlainDateString } from "@airway/contract/dates";
import { Hono } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { RecordingsError, WaveformService } from "./waveform-service.ts";

/** Lists the services that the recordings route calls on one channel. */
export type RecordingServices = {
  waveform: Pick<WaveformService, "recordings">;
};

// Matches one entity tag, such as W/"abc" or "abc", and captures the text between the quotes.
const ENTITY_TAG = /^(?:W\/)?"(?<version>[^"]*)"$/v;

// Returns the status that tRPC responds with for the same error.
function statusOf(error: RecordingsError): 404 | 408 | 412 | 500 | 503 {
  switch (error.kind) {
    case "not_found":
      return 404;
    // The viewer tells the reader that the file changed and that the next import will read it.
    case "file_changed":
      return 412;
    case "timeout":
      return 408;
    case "unavailable":
      return 503;
    case "unreadable":
    case "sql_error":
    case "cancelled":
      return 500;
  }
}

/**
 * Serves `GET /<night>`, which returns a night's recording files as a `multipart/form-data` body.
 * Each part holds one whole file. The part's name is the file's kind, `brp` or `pld`, and the parts
 * are in path order.
 *
 * The `ETag` is the files' version, and `Cache-Control: private, no-cache` makes a browser store
 * the response and revalidate it on every load. When a request's `If-None-Match` matches the
 * current version, the route responds with 304 before the service reads any file. `createApp`
 * mounts `requireAuthor` and `zstd` in front of these routes.
 */
export function routes(services: Record<Channel, RecordingServices>): Hono<AuthorEnv> {
  const app = new Hono<AuthorEnv>();

  app.get("/:night", async (c) => {
    const night = PlainDateString.safeParse(c.req.param("night"));

    if (!night.success) {
      return c.json({ error: "bad_night" }, 400);
    }

    const known = ENTITY_TAG.exec(c.req.header("If-None-Match") ?? "")?.groups?.["version"] ?? null;
    const result = await services[c.var.author.channel].waveform.recordings(
      { night: night.data },
      known,
      c.req.raw.signal,
    );

    return result.match(
      (recordings) => {
        const headers = {
          ETag: `W/"${recordings.version}"`,
          "Cache-Control": "private, no-cache",
        };

        if (recordings.kind === "unchanged") {
          // zstd adds Vary to the 200 response, so the 304 sets it here too.
          return c.body(null, 304, { ...headers, Vary: "Accept-Encoding" });
        }

        const form = new FormData();

        for (const { kind, name, bytes } of recordings.files) {
          form.append(kind, new Blob([bytes]), name);
        }

        return new Response(form, { headers });
      },
      (error) => c.json({ error: error.kind }, statusOf(error)),
    );
  });

  return app;
}
