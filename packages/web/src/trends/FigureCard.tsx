import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * Resolves to one card's contents. `children` is the figure without its unit. `difference` is the
 * badge's text, or null to hide the badge.
 */
type FigureCardProps = {
  title: ReactNode;
  difference: string | null;
  unit: string;
  footer: string;
  children: ReactNode;
};

/** Renders one of the cards for a night: a title, a badge, a figure, and a footer. */
export function FigureCard({
  title,
  difference,
  unit,
  footer,
  children,
}: FigureCardProps): React.JSX.Element {
  return (
    <Card className="tabular-nums max-sm:[--card-spacing:--spacing(3)]">
      <CardHeader>
        <CardTitle className="text-sm font-normal text-muted-foreground">
          <h3 className="flex items-center gap-1">{title}</h3>
        </CardTitle>
        {difference === null ? null : (
          <CardAction>
            <Badge variant="outline">{difference}</Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-wrap items-baseline gap-x-1 text-2xl leading-none font-semibold tracking-tight sm:text-3xl">
        {children}
        {unit === "" ? null : (
          <span className="text-sm font-normal tracking-normal text-muted-foreground"> {unit}</span>
        )}
      </CardContent>
      {/* The footer grows to fill the card's spare height, so the figures in a row line up when one
          footer wraps. */}
      <CardFooter className="flex-1 items-start py-2.5 text-xs text-muted-foreground">
        {footer}
      </CardFooter>
    </Card>
  );
}
