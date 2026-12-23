import { DrizzleQueryError } from "drizzle-orm/errors";
import pg from "pg";
import { describe, expect, test } from "vitest";
import { ConnectionFailed, getErrorKind } from "../../src/db/query.ts";

/** Builds the error that pg throws for a Postgres error with SQLSTATE `code`. */
function databaseError(code: string): pg.DatabaseError {
  const error = new pg.DatabaseError("synthetic failure", 0, "error");
  error.severity = "ERROR";
  error.code = code;

  return error;
}

const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
  code: "ECONNREFUSED",
  syscall: "connect",
});

describe("getErrorKind", () => {
  test.for<[string, unknown, string]>([
    [
      "an error with a kind",
      Object.assign(new Error("bad header"), { kind: "bad_header" }),
      "bad_header",
    ],
    ["a failed connection (08006)", databaseError("08006"), "unavailable"],
    ["too many connections (53300)", databaseError("53300"), "unavailable"],
    ["a query that ran out of memory (53200)", databaseError("53200"), "DatabaseError"],
    ["a terminated backend (57P01)", databaseError("57P01"), "unavailable"],
    ["a query that a standby cancelled (40001)", databaseError("40001"), "unavailable"],
    ["a statement timeout (57014)", databaseError("57014"), "DatabaseError"],
    ["a constraint violation (23505)", databaseError("23505"), "DatabaseError"],
    ["a refused socket", refused, "unavailable"],
    [
      "a pool that can't connect",
      new ConnectionFailed("connect_failed", { cause: refused }),
      "unavailable",
    ],
    [
      "a Postgres error that Drizzle wrapped",
      new DrizzleQueryError("select 1", [], databaseError("23505")),
      "DatabaseError",
    ],
    [
      "a connection that dropped during a Drizzle statement",
      new DrizzleQueryError("select 1", [], new Error("Connection terminated unexpectedly")),
      "unavailable",
    ],
    [
      "a TypeError during a Drizzle statement",
      new DrizzleQueryError("select 1", [], new TypeError("x is undefined")),
      "TypeError",
    ],
    [
      "a DrizzleQueryError whose cause has a kind",
      new DrizzleQueryError(
        "select 1",
        [],
        Object.assign(new Error("bad header"), { kind: "bad_header" }),
      ),
      "bad_header",
    ],
    [
      "a missing file",
      Object.assign(new Error("ENOENT: no such file or directory, open 'STR.edf'"), {
        code: "ENOENT",
        syscall: "open",
        path: "STR.edf",
      }),
      "Error",
    ],
    ["any other error", new TypeError("x is undefined"), "TypeError"],
    ["a value that isn't an error", "boom", "string"],
  ])("%s", ([, error, kind]) => {
    expect(getErrorKind(error)).toBe(kind);
  });
});
