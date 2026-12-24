import type { Cell } from "@airway/contract/api/query";
import type { SqlKind, SqlResult } from "@airway/contract/api/sql";
import { describe, expect, it } from "vitest";
import { buildSqlColumns } from "../../src/explore/sqlResult.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

/** Returns a result whose columns have the given names and kinds. */
const result = (columns: Record<string, SqlKind>, rows: Cell[][]): SqlResult => ({
  columns: Object.entries(columns).map(([name, kind]) => ({ name, kind })),
  rows,
  truncated: false,
});

describe("buildSqlColumns", () => {
  it("sets each number column's decimals to the most that any of its values needs, up to three", () => {
    const columns = buildSqlColumns(
      result({ night: "date", whole: "number", tenths: "number", long: "number" }, [
        [date("2030-01-01"), 12, 0.5, 1 / 3],
        // Float arithmetic returns 0.1 + 0.2 as 0.30000000000000004, and the column still needs one decimal.
        [date("2030-01-02"), null, 0.1 + 0.2, 4],
      ]),
    );

    expect(columns).toEqual([
      { key: "c0", label: "night", kind: "date" },
      { key: "c1", label: "whole", kind: "number", unit: { unit: "", decimals: 0 } },
      { key: "c2", label: "tenths", kind: "number", unit: { unit: "", decimals: 1 } },
      { key: "c3", label: "long", kind: "number", unit: { unit: "", decimals: 3 } },
    ]);
  });

  it("uses the unit and decimals that the server sends for a column", () => {
    const columns = buildSqlColumns({
      columns: [
        { name: "leak", kind: "number", unit: { unit: "L/s", decimals: 2 } },
        { name: "pressure", kind: "number", unit: { unit: "cmH2O", decimals: 2 } },
        { name: "ahi", kind: "number", unit: { unit: "", decimals: 1 } },
      ],
      rows: [[0.4, 10, 2]],
      truncated: false,
    });

    expect(columns).toEqual([
      { key: "c0", label: "leak", kind: "number", unit: { unit: "L/s", decimals: 2 } },
      { key: "c1", label: "pressure", kind: "number", unit: { unit: "cmH₂O", decimals: 2 } },
      { key: "c2", label: "ahi", kind: "number", unit: { unit: "", decimals: 1 } },
    ]);
  });

  it("ignores a NaN value when it sets a column's decimals", () => {
    const columns = buildSqlColumns(result({ whole: "number" }, [[12], [Number.NaN]]));

    expect(columns).toEqual([
      { key: "c0", label: "whole", kind: "number", unit: { unit: "", decimals: 0 } },
    ]);
  });
});
