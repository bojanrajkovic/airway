import { transformer } from "@airway/contract/transformer";
import { Channel } from "@airway/contract/author";
import { TRPCError } from "@trpc/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LogLevel } from "../../src/config.ts";
import { ConnectionFailed } from "../../src/db/query.ts";
import { createLogger } from "../../src/logger.ts";
import { procedure, router } from "../../src/trpc/init.ts";
import { alwaysReady, testApp, testCore, testDb, testServices } from "../support/core.ts";

const app = testApp(testCore(), testDb(), { webRoot: undefined, checkReadiness: alwaysReady });

const Success = z.object({ result: z.object({ data: z.unknown() }) });

/** Decodes the data in a tRPC success response with the shared transformer. */
const decode = (body: unknown): unknown =>
  transformer.parse(JSON.stringify(Success.parse(body).result.data));

describe("the tRPC API", () => {
  it("answers ping over GET with the caller's label", async () => {
    const response = await app.request("/trpc/ping");

    expect(response.status).toBe(200);
    expect(decode(await response.json())).toEqual({ author: "Sam" });
  });

  it("answers a query sent as POST, for inputs too long for a URL", async () => {
    const response = await app.request("/trpc/ping", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(transformer.serialize(undefined)),
    });

    expect(response.status).toBe(200);
    expect(decode(await response.json())).toEqual({ author: "Sam" });
  });

  it("answers a batch of calls in one request", async () => {
    const response = await app.request("/trpc/ping,ping?batch=1&input={}");

    expect(response.status).toBe(200);
    const bodies = z.array(z.unknown()).parse(await response.json());
    expect(bodies.map(decode)).toEqual([{ author: "Sam" }, { author: "Sam" }]);
  });

  it("answers 404 for a procedure that doesn't exist", async () => {
    expect((await app.request("/trpc/missing")).status).toBe(404);
  });
});

describe("a procedure that throws", () => {
  /** `failure` is the error that the caller receives, and `lines` contains the parsed log lines. */
  type Failed = { failure: unknown; lines: unknown[] };

  /** Calls a procedure that throws `error`. */
  async function failWith(error: Error): Promise<Failed> {
    const lines: unknown[] = [];
    const caller = router({
      fail: procedure.query(() => {
        throw error;
      }),
    }).createCaller({
      services: testServices(testCore(), testDb()).web,
      author: { email: "sam@example.test", name: "Sam", channel: Channel.Web },
      signal: new AbortController().signal,
      log: createLogger(LogLevel.Info, { write: (line) => lines.push(JSON.parse(line)) }),
    });

    const failure = await caller.fail().catch((thrown: unknown) => thrown);

    return { failure, lines };
  }

  it.each([
    [
      "a failed database connection",
      new ConnectionFailed("connect_failed", { cause: new Error("refused") }),
      "SERVICE_UNAVAILABLE",
    ],
    ["any other error", new TypeError("bug"), "INTERNAL_SERVER_ERROR"],
  ])("maps %s to a code, and logs the error once", async (_name, error, code) => {
    const { failure, lines } = await failWith(error);

    expect(failure).toBeInstanceOf(TRPCError);
    expect(failure).toMatchObject({ code, message: code });
    expect(lines).toMatchObject([
      { path: "fail", msg: "procedure failed", err: { message: error.message } },
    ]);
  });

  it("passes a TRPCError through unchanged and doesn't log it", async () => {
    const missing = new TRPCError({ code: "NOT_FOUND", message: "no such note" });

    const { failure, lines } = await failWith(missing);

    expect(failure).toBe(missing);
    expect(lines).toEqual([]);
  });
});
