import pg from "pg";
import { describe, expect, test } from "vitest";
import { capRows, classify, wrapStatement, type RunError } from "../../src/db/run.ts";

/** Builds the error that pg throws for a Postgres error with `code`. */
function databaseError(message: string, code: string): pg.DatabaseError {
  const error = new pg.DatabaseError(message, message.length, "error");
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

describe("classify", () => {
  const dropped = new Error("Connection terminated unexpectedly");
  const terminated = databaseError("terminating connection due to administrator command", "57P01");
  const full = databaseError("sorry, too many clients already", "53300");
  const conflict = databaseError("canceling statement due to conflict with recovery", "40001");
  const deadlock = databaseError("canceling statement due to conflict with recovery", "40P01");

  test.for<[string, unknown, boolean, RunError]>([
    [
      "a Postgres error is a SQL error with its message",
      databaseError('relation "nigths" does not exist', "42P01"),
      false,
      { kind: "sql_error", message: 'relation "nigths" does not exist' },
    ],
    [
      "a cancelled statement is a timeout when the caller didn't abort",
      databaseError("canceling statement due to statement timeout", "57014"),
      false,
      { kind: "timeout" },
    ],
    [
      "a dropped connection is cancelled when the caller aborted",
      dropped,
      true,
      { kind: "cancelled" },
    ],
    [
      "a value that a parser refuses is a SQL error",
      new RangeError("int8 value is outside JavaScript's safe integer range"),
      false,
      { kind: "sql_error", message: "int8 value is outside JavaScript's safe integer range" },
    ],
    [
      "a terminated backend is unavailable",
      terminated,
      false,
      { kind: "unavailable", cause: terminated },
    ],
    [
      "a server with no connection slots left is unavailable",
      full,
      false,
      { kind: "unavailable", cause: full },
    ],
    [
      "an out-of-memory error is a SQL error with Postgres's message",
      databaseError("out of memory", "53200"),
      false,
      { kind: "sql_error", message: "out of memory" },
    ],
    [
      "a query that a standby cancels is unavailable",
      conflict,
      false,
      { kind: "unavailable", cause: conflict },
    ],
    [
      "a query that a standby cancels to end a deadlock is unavailable",
      deadlock,
      false,
      { kind: "unavailable", cause: deadlock },
    ],
    [
      "a dropped connection is unavailable",
      dropped,
      false,
      { kind: "unavailable", cause: dropped },
    ],
  ])("%s", ([, error, aborted, expected]) => {
    expect(classify(error, aborted)).toEqual(expected);
  });
});
