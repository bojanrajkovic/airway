import { valuesOf } from "@airway/contract/enum";
import { NoteCategory } from "@airway/contract/notes/values";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from "@/components/ui/combobox";

/**
 * Resolves to the picked categories and the function that `CategoryFilter` calls with the new list
 * when the reader adds or removes a category.
 */
type CategoryFilterProps = {
  categories: NoteCategory[];
  onChange: (categories: NoteCategory[]) => void;
};

/**
 * Renders the category filter of the notes list. Each picked category is a tag with a remove
 * button. Typing in the box filters the options. The box shows "All categories" until the reader
 * picks one.
 */
export function CategoryFilter({ categories, onChange }: CategoryFilterProps): React.JSX.Element {
  const anchor = useComboboxAnchor();

  return (
    <Combobox items={valuesOf(NoteCategory)} multiple onValueChange={onChange} value={categories}>
      <ComboboxChips ref={anchor}>
        {categories.map((category) => (
          <ComboboxChip key={category}>{category}</ComboboxChip>
        ))}
        <ComboboxChipsInput
          aria-label="Categories"
          placeholder={categories.length === 0 ? "All categories" : ""}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>No categories found.</ComboboxEmpty>
        <ComboboxList>
          {(category: NoteCategory) => (
            <ComboboxItem key={category} value={category}>
              {category}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
