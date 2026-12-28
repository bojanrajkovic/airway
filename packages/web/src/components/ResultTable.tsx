import type { Cell as Value, ResultColumn } from "@airway/contract/api/query";
import type { SqlKind } from "@airway/contract/api/sql";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCell, getTimeFormat } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";

/** The table shows this many rows at first, and each "Show more" press adds this many. */
const PAGE_ROWS = 200;

/**
 * Resolves to one table row: its key, one value per column, and `lead`. `lead` is null or an
 * element, such as a color swatch, that the first cell shows before its text. In a row with
 * `href`, the first cell's text is a link to that path, and a click anywhere on the row follows
 * it.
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
 * `onRowActiveChange` with a body row's ID and `true` when the pointer enters the row or focus
 * moves into it, and with `false` when the pointer or focus leaves. With `selection`, the first
 * cell's text is a button, and a click anywhere on the row presses it. A press passes the row's ID
 * to `selection.onSelect`. The row whose ID is `selection.selectedId` shows as selected, and its
 * button is pressed.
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
  // The link or button in a row's first cell covers the whole row, so a click anywhere on the row
  // reaches it.
  const cover =
    "rounded-sm outline-none after:absolute after:inset-0 focus-visible:ring-3 focus-visible:ring-ring/50";
  const renderName = (text: string, id: string, href: string | undefined): React.ReactNode => {
    if (href !== undefined) {
      return (
        <Link className={cn(cover, "underline-offset-4 hover:underline")} to={href}>
          {text}
        </Link>
      );
    }

    return selection === undefined ? (
      text
    ) : (
      <button
        aria-pressed={selection.selectedId === id}
        className={cn(cover, "cursor-pointer")}
        onClick={() => {
          selection.onSelect(id);
        }}
        type="button"
      >
        {text}
      </button>
    );
  };

  const renderCells = (
    values: Value[],
    lead: React.ReactNode,
    row: Pick<ResultRow, "id" | "href"> | null,
  ): React.JSX.Element[] =>
    columns.map((column, index) => {
      const barMax = row === null ? undefined : column.barMax;
      const share = barMax === undefined ? null : computeBarShare(values[index] ?? null, barMax);
      const text = textOf(values, index);
      const content = index === 0 && row !== null ? renderName(text, row.id, row.href) : text;
      const inner =
        barMax === undefined ? (
          <span className="inline-flex items-center gap-2">
            {index === 0 ? lead : null}
            {content}
          </span>
        ) : (
          // The track is before the number and fills the rest of the cell's width.
          <span className="flex items-center gap-2">
            {index === 0 ? lead : null}
            <span aria-hidden="true" className="min-w-18 flex-1">
              {share === null ? null : (
                <span
                  className="block h-2 rounded-xs bg-series-1"
                  data-bar=""
                  style={{ inlineSize: `${String(share)}%` }}
                />
              )}
            </span>
            <span style={{ minInlineSize: `${String(numberWidths[index] ?? 0)}ch` }}>
              {content}
            </span>
          </span>
        );

      // The first cell names its row, so it's a row header with a body cell's look.
      return index === 0 ? (
        <th
          className="p-2 text-left align-middle font-normal whitespace-nowrap"
          key={column.key}
          scope="row"
        >
          {inner}
        </th>
      ) : (
        <TableCell
          className={cn(alignsRight(column, index) && "text-right tabular-nums")}
          key={column.key}
        >
          {inner}
        </TableCell>
      );
    });

  return (
    <div className="flex w-full flex-col items-start gap-3">
      <Table {...aria}>
        <TableHeader>
          <TableRow>
            {columns.map((column, index) => (
              <TableHead
                className={cn(alignsRight(column, index) && "text-right")}
                key={column.key}
              >
                {formatHeading(column)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, shown).map(({ id, cells: values, lead, href }) => {
            const onChange = (isActive: boolean): void => {
              onRowActiveChange?.(id, isActive);
            };

            return (
              <TableRow
                // `relative` makes the row the box that the first cell's link or button covers. Safari
                // before 27 ignores `relative` on a table row, so the row also sets a transform,
                // which has the same effect and which Safari applies.
                className="relative [transform:translate(0)]"
                data-state={selection?.selectedId === id ? "selected" : undefined}
                key={id}
                onBlur={() => {
                  onChange(false);
                }}
                onFocus={() => {
                  onChange(true);
                }}
                onPointerEnter={() => {
                  onChange(true);
                }}
                onPointerLeave={() => {
                  onChange(false);
                }}
              >
                {renderCells(values, lead, { id, ...(href === undefined ? {} : { href }) })}
              </TableRow>
            );
          })}
        </TableBody>
        {footer === null ? null : (
          <TableFooter>
            <TableRow>{renderCells(footer, null, null)}</TableRow>
          </TableFooter>
        )}
      </Table>
      {more > 0 ? (
        <Button
          onClick={() => {
            setShown(shown + PAGE_ROWS);
          }}
          variant="outline"
        >
          Show {more} more
        </Button>
      ) : null}
    </div>
  );
}
