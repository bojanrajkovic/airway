import type { Cell as Value, ResultColumn } from "@airway/contract/api/query";
import type { SqlKind } from "@airway/contract/api/sql";
import clsx from "clsx";
import { useState } from "react";
import { formatCell, timeFormat } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "./aria/Button.tsx";
import { Cell, Column, Row, Table, TableBody, TableFooter, TableHeader } from "./aria/Table.tsx";
import styles from "./ResultTable.module.css";

/** The table shows this many rows at first, and each "Show more" press adds this many. */
const PAGE_ROWS = 200;

/**
 * Resolves to one table row: its key, one value per column, and `lead`. `lead` is null or an
 * element, such as a color swatch, that the first cell shows before its text. A row with `href`
 * opens that path on a click, or on Enter.
 */
export type ResultRow = { id: string; cells: Value[]; lead: React.ReactNode; href?: string };

/**
 * Resolves to one of the table's columns. A builder result's column has a registry kind, and a SQL
 * result's column has a SQL kind.
 */
export type TableColumn = Omit<ResultColumn, "kind"> & { kind: ResultColumn["kind"] | SqlKind };

/**
 * Resolves to the table's inputs. `columns` lists each column's label, kind, and unit. `footer` is
 * a row of totals under the body, or null for a table without one. `ResultTable` calls
 * `onRowActiveChange` with a body row's ID and `true` when the pointer enters the row or the row
 * gains focus, and with `false` when the pointer leaves or the row loses focus. With `selection`,
 * a click on a body row, or Enter or Space on it, selects the row and passes its ID to
 * `selection.onSelect`. The row whose ID is `selection.selectedId` shows as selected.
 */
export type ResultTableProps = {
  "aria-label": string;
  id: string;
  columns: TableColumn[];
  rows: ResultRow[];
  footer: Value[] | null;
  onRowActiveChange?: (id: string, isActive: boolean) => void;
  selection?: { selectedId: string | null; onSelect: (id: string) => void };
};

// The first column names each row, so it stays aligned left even when it holds numbers.
const alignsRight = ({ kind }: TableColumn, index: number): boolean =>
  index > 0 && (kind === "number" || kind === "integer");

/** Returns a column's header text, such as `P95(duration) · s`. */
const heading = ({ label, unit }: TableColumn): string =>
  unit === undefined || unit.unit === "" ? label : `${label} · ${unit.unit}`;

/**
 * Renders a query result as a table. Each cell shows its value in the column's unit, with times in
 * the home zone. When a time in a column has a second other than 0, every time in the column shows
 * its seconds. When a column's dates fall in more than one calendar year, every date in the column
 * shows its year. Numbers align right, except in the first column. The table shows the first 200
 * rows, and a button under it shows 200 more.
 */
export function ResultTable({
  columns,
  rows,
  footer,
  onRowActiveChange,
  selection,
  ...aria
}: ResultTableProps): React.JSX.Element {
  const zone = useHomeZone();
  const [shown, setShown] = useState(PAGE_ROWS);
  const more = Math.min(PAGE_ROWS, rows.length - shown);
  const cellClass = (column: TableColumn, index: number): string =>
    clsx("react-aria-Cell", alignsRight(column, index) && styles.numeric);
  // `timeFormat` reads each column's value in the footer and in every row, including the rows that
  // the table hasn't shown yet, so a column's format stays the same when "Show more" adds rows.
  const formats = columns.map((_, index) =>
    timeFormat([...rows.map((row) => row.cells[index] ?? null), footer?.[index] ?? null], zone),
  );
  const cells = (values: Value[], lead: React.ReactNode): React.JSX.Element[] =>
    columns.map((column, index) => (
      <Cell className={cellClass(column, index)} key={column.key}>
        <span className={styles.content}>
          {index === 0 ? lead : null}
          {formatCell(values[index] ?? null, column.unit, zone, formats[index])}
        </span>
      </Cell>
    ));

  return (
    <div className={styles.wrapper}>
      <Table
        {...aria}
        {...(selection === undefined
          ? {}
          : {
              selectionMode: "single",
              // Replaces the selection on a click, without a checkbox column.
              selectionBehavior: "replace",
              selectedKeys: selection.selectedId === null ? [] : [selection.selectedId],
              onSelectionChange: (keys) => {
                const [id] = keys === "all" ? [] : [...keys];

                if (id !== undefined) {
                  selection.onSelect(String(id));
                }
              },
            })}
      >
        <TableHeader>
          {columns.map((column, index) => (
            <Column isRowHeader={index === 0} key={column.key}>
              <span className={alignsRight(column, index) ? styles.numericHead : undefined}>
                {heading(column)}
              </span>
            </Column>
          ))}
        </TableHeader>
        <TableBody items={rows.slice(0, shown)}>
          {({ id, cells: values, lead, href }) => {
            const onChange = (isActive: boolean): void => {
              onRowActiveChange?.(id, isActive);
            };

            // React Aria reports hover only on rows that have an action, so the row listens for
            // pointer events itself.
            return (
              <Row
                {...(href === undefined ? {} : { href })}
                id={id}
                onFocusChange={onChange}
                onPointerEnter={() => {
                  onChange(true);
                }}
                onPointerLeave={() => {
                  onChange(false);
                }}
              >
                {cells(values, lead)}
              </Row>
            );
          }}
        </TableBody>
        {footer === null ? null : (
          <TableFooter>
            <Row>{cells(footer, null)}</Row>
          </TableFooter>
        )}
      </Table>
      {more > 0 ? (
        <Button
          onPress={() => {
            setShown(shown + PAGE_ROWS);
          }}
          variant="secondary"
        >
          Show {more} more
        </Button>
      ) : null}
    </div>
  );
}
