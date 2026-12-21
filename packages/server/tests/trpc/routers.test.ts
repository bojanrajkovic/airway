import type { BucketRows, Finding, Note, Snapshot } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { Channel, type Author } from "@airway/contract/author";
import { DatePrecision, NoteCategory, ShortLinkKind } from "@airway/contract/notes/values";
import { TRPCError } from "@trpc/server";
import { Hono } from "hono";
import { errAsync, okAsync, type ResultAsync } from "neverthrow";
import { describe, expect, it } from "vitest";
import type { FindingError } from "../../src/findings/findings-service.ts";
import type { RunServiceError } from "../../src/history/run-service.ts";
import type { NoteError } from "../../src/notes/notes-service.ts";
import type { NightError } from "../../src/waveform/waveform-service.ts";
import type { AuthorEnv } from "../../src/auth/middleware.ts";
import { createContext, type ApiServices } from "../../src/trpc/context.ts";
import { appRouter } from "../../src/trpc/router.ts";
import { testContext } from "../support/context.ts";

const SPEC = { v: 1, dataset: "events", nights: { last: 7 } } as const;
const RESULT: QueryResult = {
  columns: [{ key: "c0", label: "COUNT", kind: "integer" }],
  nights: {
    from: Temporal.PlainDate.from("2030-01-25"),
    to: Temporal.PlainDate.from("2030-01-31"),
  },
  groups: [{ rank: 1, breakdowns: [], totals: [12] }],
  truncated: false,
};
const ROWS: BucketRows = { columns: [], rows: [], truncated: false };
const TABLE: SqlResult = {
  columns: [{ name: "n", kind: "number" }],
  rows: [[1]],
  truncated: false,
};
const LINKS = {
  link: "https://airway.example.test/explore?q=x",
  shortLink: "https://airway.example.test/s/0123456789",
};
const NOTE: Note = {
  id: 7,
  firstNight: Temporal.PlainDate.from("2030-01-25"),
  lastNight: null,
  datePrecision: DatePrecision.Day,
  startsAt: null,
  endsAt: null,
  category: NoteCategory.Equipment,
  body: "Switched to the nasal mask.",
  authorEmail: "sam@example.test",
  authorName: "Sam",
  authorChannel: Channel.Web,
  createdAt: Temporal.Instant.from("2030-01-26T14:00:00Z"),
  updatedAt: null,
  updatedByEmail: null,
  updatedByName: null,
  deletedAt: null,
};

const SNAPSHOT: Snapshot = {
  derivedVersion: 1,
  ranAt: Temporal.Instant.from("2030-02-01T14:00:00Z"),
  result: {
    columns: [{ key: "c0", label: "COUNT", kind: "integer" }],
    rows: [[12]],
    truncated: false,
  },
};
const FINDING: Finding = { note: NOTE, shortCode: "0123456789", snapshots: [SNAPSHOT] };
const IMPORTED = {
  deviceModel: "AirSense 11",
  nights: { from: RESULT.nights.from, to: RESULT.nights.to },
  derivedVersion: 1,
};

const AUTHOR: Author = { email: "sam@example.test", name: "Sam", channel: Channel.Web };

type Harness = {
  caller: ReturnType<typeof appRouter.createCaller>;
  calls: string[];
  services: ApiServices;
};

/** Returns a router caller for a web author, with services that record each call. When `fail` is set, every service returns `fail` as its error. */
function harness(fail?: RunServiceError | NoteError | FindingError | NightError): Harness {
  const calls: string[] = [];
  const answer = <T>(name: string, value: T): ResultAsync<T, never> => {
    calls.push(name);

    if (fail === undefined) {
      return okAsync(value);
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one error stands in for each service's own error union
    return errAsync(fail) as unknown as ResultAsync<T, never>;
  };

  const query: ApiServices["query"] = {
    run: () => answer("query.run", { result: RESULT, derivedVersion: 1 }),
    rows: () => answer("query.rows", ROWS),
  };
  const summary: ApiServices["summary"] = {
    range: (range) => answer("summary.range", { ...range, buckets: [], link: "" }),
    lastNight: () =>
      answer("summary.lastNight", {
        night: Temporal.PlainDate.from("2030-01-01"),
        status: "unused" as const,
      }),
    settingsChanges: () => answer("summary.settingsChanges", []),
  };
  const waveform: ApiServices["waveform"] = {
    night: ({ night }) =>
      answer("waveform.night", { night, sessions: [], segments: [], events: [] }),
  };
  const services: ApiServices = {
    waveform,
    summary,
    query,
    runs: {
      runSpec: () => answer("runs.runSpec", { ...RESULT, ...LINKS }),
      runSql: () => answer("runs.runSql", { ...TABLE, shortLink: LINKS.shortLink }),
    },
    links: {
      resolve: (code) =>
        code === "0123456789"
          ? okAsync({ kind: ShortLinkKind.Sql as const, text: "select 1" })
          : errAsync({ kind: "not_found" as const }),
    },
    history: { list: () => answer("history.list", { entries: [], before: null }) },
    notes: {
      list: () => answer("notes.list", [NOTE]),
      get: () => answer("notes.get", NOTE),
      add: (_input, author) => answer(`notes.add by ${author.name}`, NOTE),
      update: (_patch, author) => answer(`notes.update by ${author.name}`, NOTE),
      remove: () => answer("notes.remove", NOTE),
      restore: () => answer("notes.restore", NOTE),
    },
    imported: { read: () => answer(`imported.read on ${AUTHOR.channel}`, IMPORTED) },
    findings: {
      get: () => answer("findings.get", FINDING),
      runNow: () => answer(`findings.runNow on ${AUTHOR.channel}`, SNAPSHOT),
    },
  };
  const core = testContext();
  const caller = appRouter.createCaller({
    core,
    services,
    author: AUTHOR,
    signal: new AbortController().signal,
    log: core.logger,
  });

  return { caller, calls, services };
}

/** Returns the tRPC error that a call rejects with. */
async function failure(call: Promise<unknown>): Promise<Pick<TRPCError, "code" | "message">> {
  const error: unknown = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );

  return error instanceof TRPCError
    ? { code: error.code, message: error.message }
    : { code: "PARSE_ERROR", message: "the call didn't fail with a TRPCError" };
}

describe("the query, sql, links, and history routers", () => {
  it("records history through RunService for query.run and sql.run", async () => {
    const { caller, calls } = harness();

    expect(await caller.query.run(SPEC)).toEqual({ ...RESULT, ...LINKS });
    expect(await caller.sql.run({ sql: "select 1" })).toEqual({
      ...TABLE,
      shortLink: LINKS.shortLink,
    });
    expect(calls).toEqual(["runs.runSpec", "runs.runSql"]);
  });

  it("calls the query service for query.tile and query.rows without recording history", async () => {
    const { caller, calls } = harness();

    expect(await caller.query.tile(SPEC)).toEqual(RESULT);
    expect(await caller.query.rows({ spec: SPEC, breakdowns: [] })).toEqual(ROWS);
    expect(calls).toEqual(["query.run", "query.rows"]);
  });

  it("resolves a short code and responds with NOT_FOUND for an unknown code", async () => {
    const { caller } = harness();

    expect(await caller.links.resolve({ code: "0123456789" })).toEqual({
      kind: "sql",
      text: "select 1",
    });
    expect((await failure(caller.links.resolve({ code: "zzzzzzzzzz" }))).code).toBe("NOT_FOUND");
  });

  it("lists the history", async () => {
    const { caller } = harness();

    expect(await caller.history.list({})).toEqual({ entries: [], before: null });
  });

  it("includes the dataset's columns in the message for an unknown column", async () => {
    const { caller, calls } = harness();

    const error = await failure(caller.query.run({ ...SPEC, breakdowns: ["no_such_column"] }));

    expect(error.code).toBe("BAD_REQUEST");
    expect(error.message).toContain("hour_of_night");
    expect(calls).toEqual([]);
  });

  it.each<[RunServiceError, string, string, string]>([
    [
      { kind: "sql_error", message: "no such table" },
      "BAD_REQUEST",
      "INTERNAL_SERVER_ERROR",
      "no such table",
    ],
    [{ kind: "timeout" }, "TIMEOUT", "TIMEOUT", "TIMEOUT"],
    [
      { kind: "cancelled" },
      "CLIENT_CLOSED_REQUEST",
      "CLIENT_CLOSED_REQUEST",
      "CLIENT_CLOSED_REQUEST",
    ],
    [
      { kind: "unavailable", cause: new Error("down") },
      "SERVICE_UNAVAILABLE",
      "SERVICE_UNAVAILABLE",
      "SERVICE_UNAVAILABLE",
    ],
    [
      { kind: "code_collision", message: "short code 0123456789 already holds a different query" },
      "INTERNAL_SERVER_ERROR",
      "INTERNAL_SERVER_ERROR",
      "short code 0123456789 already holds a different query",
    ],
  ])(
    "maps %j to %s for sql.run and %s for query.run, with the message %j",
    async (error, sqlCode, queryCode, message) => {
      const { caller } = harness(error);

      expect(await failure(caller.sql.run({ sql: "select 1" }))).toEqual({
        code: sqlCode,
        message,
      });
      expect(await failure(caller.query.run(SPEC))).toEqual({ code: queryCode, message });
      expect((await failure(caller.query.tile(SPEC))).code).toBe(queryCode);
      expect((await failure(caller.query.rows({ spec: SPEC, breakdowns: [] }))).code).toBe(
        queryCode,
      );
    },
  );
});

describe("the notes router", () => {
  const input = {
    firstNight: NOTE.firstNight,
    category: NoteCategory.Equipment as const,
    body: NOTE.body,
  };

  it("calls the notes service and passes the caller to add and update", async () => {
    const { caller, calls } = harness();

    expect(await caller.notes.list({})).toEqual([NOTE]);
    expect(await caller.notes.get({ id: 7 })).toEqual(NOTE);
    expect(await caller.notes.add(input)).toEqual(NOTE);
    expect(await caller.notes.update({ id: 7, body: "Edited." })).toEqual(NOTE);
    expect(await caller.notes.delete({ id: 7 })).toEqual(NOTE);
    expect(await caller.notes.restore({ id: 7 })).toEqual(NOTE);
    expect(calls).toEqual([
      "notes.list",
      "notes.get",
      "notes.add by Sam",
      "notes.update by Sam",
      "notes.remove",
      "notes.restore",
    ]);
  });

  it.each<[NoteError, string, string]>([
    [
      {
        kind: "invalid",
        reason: "notes_last_night_order",
        message: "The last night must be on or after the first night.",
      },
      "BAD_REQUEST",
      "The last night must be on or after the first night.",
    ],
    [{ kind: "not_found" }, "NOT_FOUND", "NOT_FOUND"],
    [
      { kind: "unavailable", cause: new Error("down") },
      "SERVICE_UNAVAILABLE",
      "SERVICE_UNAVAILABLE",
    ],
  ])("maps %j to %s with the message %j", async (error, code, message) => {
    const { caller } = harness(error);

    expect(await failure(caller.notes.add(input))).toEqual({ code, message });
    expect((await failure(caller.notes.update({ id: 7, body: "Edited." }))).code).toBe(code);
  });
});

describe("app.status", () => {
  it("reads the imported data on the caller's channel and returns the status", async () => {
    const { caller, calls } = harness();

    expect(await caller.app.status()).toEqual({
      displayName: "Test Patient",
      age: { years: 13, months: 7 },
      ruleSet: "pediatric",
      deviceModel: "AirSense 11",
      nights: { first: RESULT.nights.from, last: RESULT.nights.to },
      derivedVersion: 1,
      timeZone: "America/Chicago",
    });
    expect(calls).toEqual(["imported.read on web"]);
  });

  it("responds with SERVICE_UNAVAILABLE when the read fails", async () => {
    const { caller } = harness({ kind: "unavailable", cause: new Error("down") });

    expect((await failure(caller.app.status())).code).toBe("SERVICE_UNAVAILABLE");
  });
});

describe("the waveform router", () => {
  const night = Temporal.PlainDate.from("2030-01-25");

  it("returns the night's overview", async () => {
    const { caller, calls } = harness();

    expect(await caller.waveform.night({ night })).toEqual({
      night,
      sessions: [],
      segments: [],
      events: [],
    });
    expect(calls).toEqual(["waveform.night"]);
  });

  it.each<[NightError, string]>([
    [{ kind: "not_found" }, "NOT_FOUND"],
    [{ kind: "sql_error", message: "column gone" }, "INTERNAL_SERVER_ERROR"],
    [{ kind: "timeout" }, "TIMEOUT"],
  ])("maps %j to %s", async (error, code) => {
    const { caller } = harness(error);

    expect((await failure(caller.waveform.night({ night }))).code).toBe(code);
  });
});

describe("the findings router", () => {
  it("calls the findings service and runs the query on the caller's channel", async () => {
    const { caller, calls } = harness();

    expect(await caller.findings.get({ id: 7 })).toEqual(FINDING);
    expect(await caller.findings.runNow({ id: 7 })).toEqual(SNAPSHOT);
    expect(calls).toEqual(["findings.get", "findings.runNow on web"]);
  });

  it.each<[FindingError, string]>([
    [{ kind: "invalid", message: "A finding needs a builder query." }, "BAD_REQUEST"],
    [{ kind: "not_found" }, "NOT_FOUND"],
    [{ kind: "timeout" }, "TIMEOUT"],
    [{ kind: "sql_error", message: "column gone" }, "INTERNAL_SERVER_ERROR"],
  ])("maps %j to %s", async (error, code) => {
    const { caller } = harness(error);

    expect((await failure(caller.findings.get({ id: 7 }))).code).toBe(code);
    expect((await failure(caller.findings.runNow({ id: 7 }))).code).toBe(code);
  });
});

describe("createContext", () => {
  it.each([Channel.Web, Channel.Mcp])(
    "picks the services for an author on the %s channel",
    async (channel) => {
      const services = { [Channel.Web]: harness().services, [Channel.Mcp]: harness().services };
      let picked: ApiServices | undefined = undefined;
      const app = new Hono<AuthorEnv>()
        .use(async (c, next) => {
          c.set("author", { ...AUTHOR, channel });
          await next();
        })
        .get("/", (c) => {
          picked = createContext(testContext(), services, c).services;

          return c.body(null);
        });

      await app.request("/");

      expect(picked).toBe(services[channel]);
    },
  );
});
