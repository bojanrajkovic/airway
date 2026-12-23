import {
  AGENT_CHARACTER_LIMIT,
  AGENT_HINT,
  AGENT_ROW_LIMIT,
  agentResult,
  type AgentResult,
} from "@airway/contract/api/agent";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatToolResult } from "../../src/mcp/result.ts";

const SHORT = "https://airway.example.test/s/abcdefghij";
const parse = (text: string): AgentResult => agentResult.parse(JSON.parse(text));

describe("formatToolResult", () => {
  it("returns every row of a small SQL result, with a short link and without an explorer link", () => {
    const text = formatToolResult({
      columns: ["night", "ahi"],
      rows: [[Temporal.PlainDate.from("2030-01-31"), 2.5]],
      truncated: false,
      shortLink: SHORT,
    });

    expect(text).toBe(
      `{"columns":["night","ahi"],"rows":[["2030-01-31",2.5]],"short_link":"${SHORT}","truncated":false}`,
    );
  });

  it("writes dates, instants, and missing values as ISO strings and null", () => {
    const { rows } = parse(
      formatToolResult({
        columns: ["at", "local", "missing"],
        rows: [
          [
            Temporal.Instant.from("2030-01-31T08:00:00Z"),
            Temporal.PlainDateTime.from("2030-01-31T02:00:00"),
            null,
          ],
        ],
        truncated: false,
        shortLink: SHORT,
      }),
    );

    expect(rows).toEqual([["2030-01-31T08:00:00Z", "2030-01-31T02:00:00", null]]);
  });

  it("keeps the hint when the service already dropped rows", () => {
    const result = parse(
      formatToolResult({
        columns: ["n"],
        rows: [[1]],
        truncated: true,
        link: "l",
        shortLink: SHORT,
      }),
    );

    expect(result).toEqual({
      columns: ["n"],
      rows: [[1]],
      link: "l",
      short_link: SHORT,
      truncated: true,
      hint: AGENT_HINT,
    });
  });

  it("keeps the JSON within the character limit, returns a prefix of the rows, and sets `truncated` when it drops any", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.array(fc.oneof(fc.string({ maxLength: 400 }), fc.double({ noNaN: true })))),
        fc.option(fc.webUrl(), { nil: undefined }),
        (rows, link) => {
          const text = formatToolResult({
            columns: ["a", "b"],
            rows,
            truncated: false,
            ...(link === undefined ? {} : { link }),
            shortLink: SHORT,
          });
          const result = parse(text);

          expect(text.length).toBeLessThanOrEqual(AGENT_CHARACTER_LIMIT);
          expect(result.rows.length).toBeLessThanOrEqual(AGENT_ROW_LIMIT);
          expect(result.rows).toEqual(
            JSON.parse(JSON.stringify(rows.slice(0, result.rows.length))),
          );
          expect(result.truncated).toBe(result.rows.length < rows.length);
        },
      ),
    );
  });
});
