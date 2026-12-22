import { DrizzleQueryError } from "drizzle-orm/errors";
import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";
import { databaseFailure } from "../../src/db/failure.ts";

const wrapped = (cause: Error): DrizzleQueryError =>
  new DrizzleQueryError("insert into notes", ["synthetic body"], cause);

describe("databaseFailure", () => {
  it("leaves out the row's values when Postgres refuses a row", () => {
    const cause = Object.assign(new DatabaseError("violates a check constraint", 0, "error"), {
      code: "23514",
      constraint: "notes_body",
      detail: "Failing row contains (synthetic body).",
    });

    expect(databaseFailure(wrapped(cause))).toEqual({
      name: "error",
      code: "23514",
      constraint: "notes_body",
      message: "violates a check constraint",
    });
  });

  it("keeps the code and message of a connection error, whether or not Drizzle wrapped it", () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
    const failure = { name: "Error", code: "ECONNREFUSED", message: cause.message };

    expect(databaseFailure(wrapped(cause))).toEqual(failure);
    expect(databaseFailure(cause)).toEqual(failure);
  });
});
