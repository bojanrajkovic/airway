import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";

/**
 * Resolves to the heading and the explanation that an empty state shows. With `chart`, the heading
 * and the explanation are centered under a drawing of a dashed line, for a section whose chart has
 * no data yet.
 */
type EmptyStateProps = { title: string; chart?: boolean; children: React.ReactNode };

/** Renders a short heading and explanation in an empty section. */
export function EmptyState({ title, chart = false, children }: EmptyStateProps): React.JSX.Element {
  return (
    <Empty className={chart ? "py-12" : "items-start px-0 text-left"}>
      <EmptyHeader className={chart ? undefined : "max-w-xl items-start"}>
        {chart ? (
          // A dashed line over a baseline, which stands in for the chart that isn't there yet.
          <EmptyMedia>
            <svg aria-hidden="true" className="h-12 w-30 fill-none" viewBox="0 0 120 48">
              <line className="stroke-border" x1="0" x2="120" y1="47" y2="47" />
              <polyline
                className="stroke-marker-line stroke-[1.4] [stroke-dasharray:3_3] [stroke-linejoin:round]"
                points="2,36 16,31 30,37 44,22 58,27 72,14 86,24 100,10 118,17"
              />
            </svg>
          </EmptyMedia>
        ) : null}
        <h2 className="font-heading text-sm font-medium tracking-tight">{title}</h2>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
