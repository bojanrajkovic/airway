import { useId } from "react";

/**
 * Resolves to a builder row's label and content. `children` receives the label's ID, so the row's
 * control can reference the label with `aria-labelledby`. `ref` receives the row's element.
 */
type BuilderRowProps = {
  label: string;
  children: (labelId: string) => React.ReactNode;
  ref?: React.Ref<HTMLDivElement> | undefined;
};

/**
 * Renders a builder row with the label in a narrow column and the content beside it. Below 640 px,
 * the label is above the content. A rule separates the row from the row before it.
 */
export function BuilderRow({ label, children, ref }: BuilderRowProps): React.JSX.Element {
  const labelId = useId();

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-3 py-2 not-first:border-t sm:grid-cols-[104px_minmax(0,1fr)]"
      ref={ref}
    >
      {/* At 640 px and wider, the label is as tall as a control, so it lines up with the row's first control. */}
      <span
        className="flex items-center pb-1 text-xs text-muted-foreground sm:min-h-8 sm:pb-0"
        id={labelId}
      >
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{children(labelId)}</div>
    </div>
  );
}
