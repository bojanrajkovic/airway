import { Channel, type Author } from "@airway/contract/author";
import { FileKind } from "@airway/contract/derived/values";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AuthorEnv } from "../../src/auth/middleware.ts";
import { routes } from "../../src/waveform/routes.ts";
import type { RecordingsError, WaveformService } from "../../src/waveform/waveform-service.ts";
import { testCore, testDb, testServices } from "../support/core.ts";

const AUTHOR: Author = { name: "Sam Rivera", email: "sam@example.test", channel: Channel.Web };
const BRP = new Uint8Array([1, 2, 3, 4]);
const PLD = new Uint8Array([5, 6]);
const FILES = [
  { kind: FileKind.Brp, name: "20300107_221500_BRP.edf", bytes: BRP },
  { kind: FileKind.Pld, name: "20300107_221500_PLD.edf", bytes: PLD },
] as const;

type Recordings = WaveformService["readRecordings"];

/**
 * Returns an app that sets a fixed author and mounts the routes with a service whose
 * `readRecordings` method is `recordings`.
 */
function appWith(recordings: Recordings): Hono<AuthorEnv> {
  const { web } = testServices(testCore(), testDb());
  vi.spyOn(web.waveform, "readRecordings").mockImplementation(recordings);

  return new Hono<AuthorEnv>()
    .use(async (c, next) => {
      c.set("author", AUTHOR);
      await next();
    })
    .route("/recordings", routes(web));
}

// Serves the same files, at version "v1", for every night.
const app = appWith(
  async (_night, known) =>
    await Promise.resolve(
      known === "v1"
        ? { kind: "unchanged", version: "v1" }
        : { kind: "changed", version: "v1", files: [...FILES] },
    ),
);

/** Reads each part of a multipart form response as `{ kind, name, bytes }`. */
async function partsOf(response: Response): Promise<unknown[]> {
  // oxlint-disable-next-line typescript/no-deprecated -- the response comes from airway's own route
  const form = await response.formData();

  return await Promise.all(
    [...form.entries()].map(async ([kind, file]) =>
      file instanceof File
        ? { kind, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
        : { kind },
    ),
  );
}

describe("GET /recordings/:night", () => {
  it("returns each file as a form part named for its kind, with the version as a weak ETag", async () => {
    const response = await app.request("/recordings/2030-01-07");

    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBe('W/"v1"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(await partsOf(response)).toEqual(FILES);
  });

  it.each([['W/"v1"'], ['"v1"']])(
    "responds with 304 and an empty body when If-None-Match is %s",
    async (tag) => {
      const response = await app.request("/recordings/2030-01-07", {
        headers: { "If-None-Match": tag },
      });

      expect(response.status).toBe(304);
      expect(response.headers.get("ETag")).toBe('W/"v1"');
      expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(response.headers.get("Vary")).toBe("Accept-Encoding");
      expect(await response.text()).toBe("");
    },
  );

  it("returns the files when If-None-Match has another version", async () => {
    const response = await app.request("/recordings/2030-01-07", {
      headers: { "If-None-Match": 'W/"v0"' },
    });

    expect(response.status).toBe(200);
    expect(await partsOf(response)).toEqual(FILES);
  });

  it.each<[number, RecordingsError]>([
    [404, { kind: "not_found" }],
    [412, { kind: "file_changed", path: "DATALOG/20300107/20300107_221500_BRP.edf" }],
    [408, { kind: "timeout" }],
    [499, { kind: "cancelled" }],
    [500, { kind: "sql_error", code: "42P01", message: "relation does not exist" }],
  ])("responds with %i and the error's kind for %o", async (status, error) => {
    const failing = appWith(async () => await Promise.resolve(error));

    const response = await failing.request("/recordings/2030-01-07");

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: error.kind });
  });

  it("responds with 400 for a night that isn't a date", async () => {
    const response = await app.request("/recordings/last-night");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_night" });
  });
});
