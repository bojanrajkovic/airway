import type { Cell as Value, ResultColumn } from "@airway/contract/api/query";
import type { SqlKind } from "@airway/contract/api/sql";
import clsx from "clsx";
import { useState } from "react";
import { formatCell, getTimeFormat } from "../lib/format.ts";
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
 * result's column has a SQL kind. With `barMax`, each body cell of the column draws a bar before its
 * number, and a value equal to `barMax` fills the bar's track. The footer cell has no bar, because
 * its total can be larger than any group's value.
 */
export type TableColumn = Omit<ResultColumn, "kind"> & {
  kind: ResultColumn["kind"] | SqlKind;
  barMax?: number;
};

/**
 * Resolves to the table's inputs. `columns` lists each column's label, kind, and unit. `footer` is
 * a row of totals under the body, or null for a table without one. `ResultTable` calls
 * `onRowActiveChange` with a body row's ID and `true` when the pointer enters the row or the row
 * gains focus, and with `false` when the pointer leaves or the row loses focus. With `selection`,
 * a click on a body row, or Enter or Space on it, selects the row and passes its ID to
 * `selection.onSelect`. The row whose ID is `selection.selectedId` shows as selected.
 */
type ResultTableProps = {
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
const formatHeading = ({ label, unit }: TableColumn): string =>
  unit === undefined || unit.unit === "" ? label : `${label} · ${unit.unit}`;

/**
 * Returns the width of a value's bar as a percentage of the track. Returns null for a value that
 * the table draws without a bar: a null, a negative number, or a number that isn't finite.
 */
function computeBarShare(value: Value, barMax: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && barMax > 0
    ? Math.min(100, (value / barMax) * 100)
    : null;
}

/**
 * Renders a query result as a table. Each cell shows its value in the column's unit, with times in
 * the home zone. When a time in a column has a second other than 0, every time in the column shows
 * its seconds. When a column's dates fall in more than one calendar year, every date in the column
 * shows its year. Numbers align right, except in the first column. The table shows the first 200
 * rows, and a button under it shows 200 more.
 *
 * In a column with `barMax`, each body cell draws a bar before its number, and the footer cell
 * shows only its number. The table hides the bar from screen readers, which read the number from
 * the cell's text.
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
  const getCellClass = (column: TableColumn, index: number): string =>
    clsx("react-aria-Cell", alignsRight(column, index) && styles.numeric);
  // `getTimeFormat` reads each column's value in the footer and in every row, including the rows
  // that the table hasn't shown yet, so a column's format stays the same when "Show more" adds
  // rows.
  const formats = columns.map((_, index) =>
    getTimeFormat([...rows.map((row) => row.cells[index] ?? null), footer?.[index] ?? null], zone),
  );
  const textOf = (values: Value[], index: number): string =>
    formatCell(values[index] ?? null, columns[index]?.unit, zone, formats[index]);
  // The width of the longest number in each column with `barMax`, in characters. Every number in
  // the column renders at this width, so every row's track has the same width and a reader can
  // compare the bars.
  const numberWidths = columns.map(({ barMax }, index) =>
    barMax === undefined ? 0 : Math.max(0, ...rows.map((row) => textOf(row.cells, index).length)),
  );
  const renderCells = (
    values: Value[],
    lead: React.ReactNode,
    bars: "bars" | "no bars",
  ): React.JSX.Element[] =>
    columns.map((column, index) => {
      const barMax = bars === "bars" ? column.barMax : undefined;
      const share = barMax === undefined ? null : computeBarShare(values[index] ?? null, barMax);

      return (
        <Cell className={getCellClass(column, index)} key={column.key}>
          {barMax === undefined ? (
            <span className={styles.content}>
              {index === 0 ? lead : null}
              {textOf(values, index)}
            </span>
          ) : (
            <span className={styles.barred}>
              {index === 0 ? lead : null}
              <span aria-hidden="true" className={styles.track}>
                {share === null ? null : (
                  <span className={styles.bar} style={{ inlineSize: `${String(share)}%` }} />
                )}
              </span>
              <span style={{ minInlineSize: `${String(numberWidths[index] ?? 0)}ch` }}>
                {textOf(values, index)}
              </span>
            </span>
          )}
        </Cell>
      );
    });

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
                {formatHeading(column)}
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
                {renderCells(values, lead, "bars")}
              </Row>
            );
          }}
        </TableBody>
        {footer === null ? null : (
          <TableFooter>
            <Row>{renderCells(footer, null, "no bars")}</Row>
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
