import type { Column } from "@airway/contract/registry/define";
import { DropdownItem } from "../ui/aria/ListBox.tsx";
import styles from "./ColumnOption.module.css";
import { columnUnit } from "./labels.ts";

/** Resolves to the column that an option shows and the name of the column's dataset. */
export type ColumnOptionProps = { dataset: string; column: Column };

/**
 * Renders a column as an option of a select or a combo box. The first line has the column's name
 * and unit, and the registry's description is under it in smaller text. The option's ID and the
 * text that a combo box matches are both the column's name. The option's accessible name is all of
 * its text.
 */
export function ColumnOption({ dataset, column }: ColumnOptionProps): React.JSX.Element {
  const unit = columnUnit(dataset, column);

  return (
    <DropdownItem id={column.name} textValue={column.name}>
      <span className={styles.line}>
        <span className={styles.name}>{column.name}</span>
        {unit === undefined ? null : <span className={styles.unit}>{unit}</span>}
      </span>
      <span className={styles.description}>{column.description}</span>
    </DropdownItem>
  );
}
