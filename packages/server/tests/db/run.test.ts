import pg from "pg";
import { describe, expect, test } from "vitest";
import { ConnectionFailed } from "../../src/db/query.ts";
import {
  capRows,
  classify,
  getSqlErrorLevel,
  wrapStatement,
  type RunRefused,
} from "../../src/db/run.ts";

/** Builds the error that pg throws for a Postgres error with `code`. */
function databaseError(message: string, code: string): pg.DatabaseError {
  const error = new pg.DatabaseError(message, message.length, "error");
  error.severity = "ERROR";
  error.code = code;

  return error;
}

describe("wrapStatement", () => {
  test("puts the SQL on its own lines and limits the result to one row more than the cap", () => {
    expect(wrapStatement("select 1 -- one", 200)).toBe(
      "select * from (\nselect 1 -- one\n) q limit 201",
    );
  });
});

describe("capRows", () => {
  test("returns the same rows when there are no more than the cap", () => {
    const rows = [1, 2, 3];

    expect(capRows(rows, 3)).toEqual({ rows: [1, 2, 3], truncated: false });
    expect(capRows(rows, 3).rows).toBe(rows);
  });

  test("drops the rows past the cap and marks the result truncated", () => {
    expect(capRows([1, 2, 3, 4], 3)).toEqual({ rows: [1, 2, 3], truncated: true });
  });
});

describe("getSqlErrorLevel", () => {
  test.for<[string, string | undefined, "error" | "info"]>([
    ["a full disk", "53100", "error"],
    ["a file that Postgres can't read", "58030", "error"],
    ["corrupt data", "XX001", "error"],
    ["a missing permission", "42501", "error"],
    ["a division by zero", "22012", "info"],
    ["an attempted write", "25006", "info"],
    ["a value that a parser rejects", undefined, "info"],
  ])("maps %s (%s) to %s for either brokenSqlLevel", ([, code, level]) => {
    expect([getSqlErrorLevel(code, "error"), getSqlErrorLevel(code, "info")]).toEqual([
      level,
      level,
    ]);
  });

  test.for([
    ["a syntax error", "42601"],
    ["a missing table", "42P01"],
    ["a missing schema", "3F000"],
  ] as const)("maps %s (%s) to brokenSqlLevel", ([, code]) => {
    expect([getSqlErrorLevel(code, "error"), getSqlErrorLevel(code, "info")]).toEqual([
      "error",
      "info",
    ]);
  });
});

describe("classify", () => {
  const dropped = new Error("Connection terminated unexpectedly");

  test.for<[string, unknown, boolean, RunRefused]>([
    [
      "returns a SQL error with the code and message of a Postgres error",
      databaseError('relation "nigths" does not exist', "42P01"),
      false,
      { kind: "sql_error", code: "42P01", message: 'relation "nigths" does not exist' },
    ],
    [
      "returns a timeout for a cancelled statement when the caller didn't abort",
      databaseError("canceling statement due to statement timeout", "57014"),
      false,
      { kind: "timeout" },
    ],
    [
      "returns cancelled for a dropped connection when the caller aborted",
      dropped,
      true,
      { kind: "cancelled" },
    ],
    [
      "returns a SQL error without a code for a value that a parser rejects",
      new RangeError("int8 value is outside JavaScript's safe integer range"),
      false,
      {
        kind: "sql_error",
        code: undefined,
        message: "int8 value is outside JavaScript's safe integer range",
      },
    ],
    [
      "returns a SQL error with Postgres's message for an out-of-memory error",
      databaseError("out of memory", "53200"),
      false,
      { kind: "sql_error", code: "53200", message: "out of memory" },
    ],
  ])("%s", ([, error, aborted, expected]) => {
    expect(classify(error, aborted)).toEqual(expected);
  });

  test.for([
    ["a terminated backend", "terminating connection due to administrator command", "57P01"],
    ["a server with no connection slots left", "sorry, too many clients already", "53300"],
    [
      "a query that a standby cancels",
      "canceling statement due to conflict with recovery",
      "40001",
    ],
    [
      "a query that a standby cancels to end a deadlock",
      "canceling statement due to conflict with recovery",
      "40P01",
    ],
  ] as const)("throws Postgres's error for %s", ([, message, code]) => {
    const error = databaseError(message, code);

    expect(() => classify(error, false)).toThrow(error);
  });

  test("throws ConnectionFailed for a dropped connection", () => {
    expect(() => classify(dropped, false)).toThrow(
      new ConnectionFailed("connection_lost", { cause: dropped }),
    );
  });

  test("throws a TypeError unchanged, because a bug in airway caused it", () => {
    const bug = new TypeError("x is undefined");

    expect(() => classify(bug, false)).toThrow(bug);
  });
});
