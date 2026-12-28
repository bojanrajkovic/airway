import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/**
 * Resolves to a chip's props.
 *
 * - `label` is the chip's text. The remove button's accessible name is "Remove" followed by
 *   `label`.
 * - `children` is the content that the chip shows in place of the text, such as a button that
 *   opens the chip's editor.
 * - `onRemove` removes the chip's item. Without it, the chip has no remove button.
 */
type ChipProps = {
  label: string;
  children?: React.ReactNode;
  onRemove?: (() => void) | undefined;
};

/** Renders a badge that shows `label` or `children`, and a remove button when `onRemove` is set. */
export function Chip({ label, children = label, onRemove }: ChipProps): React.JSX.Element {
  return (
    <Badge
      // The badge clips its content by default, which would cut off a button's focus ring.
      className={cn(
        "h-6 gap-1 overflow-visible [&>button]:cursor-pointer [&>button]:rounded-sm [&>button]:outline-none [&>button]:focus-visible:ring-2 [&>button]:focus-visible:ring-ring",
        onRemove !== undefined && "pr-1",
      )}
      variant="secondary"
    >
      {children}
      {onRemove === undefined ? null : (
        <button
          aria-label={`Remove ${label}`}
          className="text-muted-foreground hover:text-foreground"
          onClick={onRemove}
          type="button"
        >
          <XIcon aria-hidden className="size-3" />
        </button>
      )}
    </Badge>
  );
}
