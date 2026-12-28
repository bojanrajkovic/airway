import { CardAction, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Resolves to the props of a tile's top row. `rule` is the muted label after the title, such as the
 * combining-rule label, or null to show the title alone. `children` goes on the right.
 */
type TileHeadProps = { title: string; rule: string | null; children: React.ReactNode };

/**
 * Renders a tile's top row as its card's header: the title and the muted label on the left, and
 * `children` on the right.
 */
export function TileHead({ title, rule, children }: TileHeadProps): React.JSX.Element {
  return (
    <CardHeader>
      <CardTitle>
        <h2 className="inline">{title}</h2>
        {rule === null ? null : (
          <span className="font-normal text-muted-foreground"> · {rule}</span>
        )}
      </CardTitle>
      <CardAction>{children}</CardAction>
    </CardHeader>
  );
}
