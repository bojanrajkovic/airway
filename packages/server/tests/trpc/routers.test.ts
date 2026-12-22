import type { BucketRows, Finding, Note, Snapshot } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import type { AppStatus } from "@airway/contract/api/status";
import { Channel, type Author } from "@airway/contract/author";
import { DatePrecision, NoteCategory, ShortLinkKind } from "@airway/contract/notes/values";
import { RuleSet } from "@airway/contract/profile";
import { TRPCError } from "@trpc/server";
import { errAsync, okAsync, ResultAsync } from "neverthrow";
import { describe, expect, it } from "vitest";
import { ConnectionFailed } from "../../src/db/query.ts";
import type { FindingError } from "../../src/findings/findings-service.ts";
import type { RunRefused } from "../../src/db/run.ts";
import type { NoteMissing, NoteRefused, NoteSaved } from "../../src/notes/notes-service.ts";
import type { NightError } from "../../src/waveform/waveform-service.ts";
import type { ApiServices } from "../../src/trpc/context.ts";
import { appRouter } from "../../src/trpc/router.ts";
import { testCore } from "../support/core.ts";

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

const SAVED: NoteSaved = { kind: "saved", note: NOTE };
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
const STATUS: AppStatus = {
  displayName: "Test Patient",
  age: { years: 13, months: 7 },
  ruleSet: RuleSet.Pediatric,
  deviceModel: "AirSense 11",
  nights: { first: RESULT.nights.from, last: RESULT.nights.to },
  derivedVersion: 1,
  timeZone: "America/Chicago",
};

const AUTHOR: Author = { email: "sam@example.test", name: "Sam", channel: Channel.Web };

type Harness = {
  caller: ReturnType<typeof appRouter.createCaller>;
  calls: string[];
};

/**
 * Returns a router caller for a web author, with services that record each call. When `fail` is an
 * `Error`, every service throws it. When `fail` is an outcome, every service returns it.
 */
function harness(
  fail?: Error | RunRefused | NoteRefused | NoteMissing | FindingError | NightError,
): Harness {
  const calls: string[] = [];
  const answer = <T>(name: string, value: T): ResultAsync<T, never> => {
    calls.push(name);

    if (fail === undefined) {
      return okAsync(value);
    }

    if (fail instanceof Error) {
      return ResultAsync.fromSafePromise(Promise.reject<T>(fail));
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one error stands in for each service's own error union
    return errAsync(fail) as unknown as ResultAsync<T, never>;
  };

  const outcome = async <T>(name: string, value: T): Promise<T> => {
    calls.push(name);

    if (fail instanceof Error) {
      throw fail;
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one outcome stands in for each service's own union
    return await Promise.resolve(fail === undefined ? value : (fail as unknown as T));
  };

  const query: ApiServices["query"] = {
    run: async () => await outcome("query.run", { kind: "ran", result: RESULT, derivedVersion: 1 }),
    rows: async () => await outcome("query.rows", { kind: "ran", result: ROWS }),
  };
  const summary: ApiServices["summary"] = {
    range: async (range) =>
      await outcome("summary.range", { kind: "ran", result: { ...range, buckets: [], link: "" } }),
    lastNight: async () =>
      await outcome("summary.lastNight", {
        kind: "ran",
        result: { night: Temporal.PlainDate.from("2030-01-01"), status: "unused" },
      }),
    settingsChanges: async () =>
      await outcome("summary.settingsChanges", { kind: "ran", result: [] }),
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
      resolve: async (code) =>
        await outcome(
          "links.resolve",
          code === "0123456789"
            ? { kind: ShortLinkKind.Sql, text: "select 1" }
            : { kind: "not_found" },
        ),
    },
    history: { list: async () => await outcome("history.list", { entries: [], before: null }) },
    notes: {
      list: async () => await outcome("notes.list", [NOTE]),
      get: async () => await outcome("notes.get", { kind: "found", note: NOTE }),
      add: async (_input, author) => await outcome(`notes.add by ${author.name}`, SAVED),
      update: async (_patch, author) => await outcome(`notes.update by ${author.name}`, SAVED),
      remove: async () => await outcome("notes.remove", SAVED),
      restore: async () => await outcome("notes.restore", SAVED),
    },
    status: { read: async () => await outcome("status.read", { kind: "ran", result: STATUS }) },
    findings: {
      get: () => answer("findings.get", FINDING),
      runNow: () => answer("findings.runNow", SNAPSHOT),
    },
  };
  const caller = appRouter.createCaller({
    services,
    author: AUTHOR,
    signal: new AbortController().signal,
    log: testCore().logger,
  });

  return { caller, calls };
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

  it.each<[RunRefused, string, string, string]>([
    [
      { kind: "sql_error", code: "42P01", message: "no such table" },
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

  it("maps a thrown ConnectionFailed to SERVICE_UNAVAILABLE", async () => {
    const { caller } = harness(new ConnectionFailed("connection_lost", {}));
    const expected = { code: "SERVICE_UNAVAILABLE", message: "SERVICE_UNAVAILABLE" };

    expect(await failure(caller.sql.run({ sql: "select 1" }))).toEqual(expected);
    expect(await failure(caller.query.run(SPEC))).toEqual(expected);
    expect(await failure(caller.query.tile(SPEC))).toEqual(expected);
  });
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

  it.each<[NoteRefused | NoteMissing, string, string]>([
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
  ])("maps %j to %s with the message %j", async (error, code, message) => {
    const { caller } = harness(error);

    expect(await failure(caller.notes.add(input))).toEqual({ code, message });
    expect((await failure(caller.notes.update({ id: 7, body: "Edited." }))).code).toBe(code);
  });

  it.each([
    [new ConnectionFailed("connect_failed", {}), "SERVICE_UNAVAILABLE"],
    [new Error("the synthetic failure"), "INTERNAL_SERVER_ERROR"],
  ])("maps a thrown %s to %s in the notes, links, and history routers", async (error, code) => {
    const { caller } = harness(error);
    const expected = { code, message: code };

    expect(await failure(caller.notes.add(input))).toEqual(expected);
    expect(await failure(caller.notes.list({}))).toEqual(expected);
    expect(await failure(caller.links.resolve({ code: "0123456789" }))).toEqual(expected);
    expect(await failure(caller.history.list({}))).toEqual(expected);
  });
});

describe("app.status", () => {
  it("returns the status from StatusService", async () => {
    const { caller, calls } = harness();

    expect(await caller.app.status()).toEqual(STATUS);
    expect(calls).toEqual(["status.read"]);
  });

  it.each<[Error | RunRefused, string]>([
    [new ConnectionFailed("connect_failed", {}), "SERVICE_UNAVAILABLE"],
    [{ kind: "sql_error", code: "53100", message: "disk full" }, "INTERNAL_SERVER_ERROR"],
  ])("maps a read that fails with %o to %s", async (error, code) => {
    const { caller } = harness(error);

    expect((await failure(caller.app.status())).code).toBe(code);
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
    [{ kind: "sql_error", code: "42P01", message: "column gone" }, "INTERNAL_SERVER_ERROR"],
    [{ kind: "timeout" }, "TIMEOUT"],
  ])("maps %j to %s", async (error, code) => {
    const { caller } = harness(error);

    expect((await failure(caller.waveform.night({ night }))).code).toBe(code);
  });
});

describe("the findings router", () => {
  it("calls the findings service", async () => {
    const { caller, calls } = harness();

    expect(await caller.findings.get({ id: 7 })).toEqual(FINDING);
    expect(await caller.findings.runNow({ id: 7 })).toEqual(SNAPSHOT);
    expect(calls).toEqual(["findings.get", "findings.runNow"]);
  });

  it.each<[FindingError, string]>([
    [{ kind: "invalid", message: "A finding needs a builder query." }, "BAD_REQUEST"],
    [{ kind: "not_found" }, "NOT_FOUND"],
    [{ kind: "timeout" }, "TIMEOUT"],
    [{ kind: "sql_error", code: "42P01", message: "column gone" }, "INTERNAL_SERVER_ERROR"],
  ])("maps %j to %s", async (error, code) => {
    const { caller } = harness(error);

    expect((await failure(caller.findings.get({ id: 7 }))).code).toBe(code);
    expect((await failure(caller.findings.runNow({ id: 7 }))).code).toBe(code);
  });
});
