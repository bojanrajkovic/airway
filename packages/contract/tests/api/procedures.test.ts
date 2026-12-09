import { expect, test } from "vitest";
import { SqlStatement } from "../../src/api/procedures.ts";

test("SqlStatement trims the statement and turns its CRLF line endings into LF", () => {
  const { sql } = SqlStatement.parse({ sql: "  select 1,\r\n  2\r\nfrom t\r\n" });

  expect(sql).toBe("select 1,\n  2\nfrom t");
});

test("SqlStatement rejects a statement that is only white space", () => {
  expect(SqlStatement.safeParse({ sql: " \r\n " }).success).toBe(false);
});
