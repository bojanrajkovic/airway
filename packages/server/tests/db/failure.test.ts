import { DrizzleQueryError } from "drizzle-orm/errors";
import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";
import { describeDatabaseFailure } from "../../src/db/failure.ts";
import { ConnectionFailed } from "../../src/db/query.ts";

const wrapped = (cause: Error): DrizzleQueryError =>
  new DrizzleQueryError("insert into notes", ["synthetic body"], cause);

describe("describeDatabaseFailure", () => {
  it("omits the row's values when Postgres rejects a row", () => {
    const cause = Object.assign(new DatabaseError("violates a check constraint", 0, "error"), {
      severity: "ERROR",
      code: "23514",
      constraint: "notes_body",
      detail: "Failing row contains (synthetic body).",
    });

    expect(describeDatabaseFailure(wrapped(cause))).toEqual({
      name: "error",
      code: "23514",
      constraint: "notes_body",
      message: "violates a check constraint",
    });
  });

  it("includes the socket error that made a pool's connection fail", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });

    expect(
      describeDatabaseFailure(wrapped(new ConnectionFailed("connect_failed", { cause: refused }))),
    ).toEqual({
      name: "ConnectionFailed",
      message: "database connection failed",
      cause: { name: "Error", code: "ECONNREFUSED", message: refused.message },
    });
  });

  it("returns the code and message of a connection error, whether or not Drizzle wrapped it", () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
    const failure = { name: "Error", code: "ECONNREFUSED", message: cause.message };

    expect(describeDatabaseFailure(wrapped(cause))).toEqual(failure);
    expect(describeDatabaseFailure(cause)).toEqual(failure);
  });
});
