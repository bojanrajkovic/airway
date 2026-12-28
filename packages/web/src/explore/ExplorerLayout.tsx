import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { TAB_LINK } from "../components/tabLink.ts";
import { useMediaQuery } from "../lib/useMediaQuery.ts";

/**
 * Resolves to the content of the explorer's areas: the query editor, the row of actions under it,
 * the results, and the side panel. `panelLabel` is the side panel's name, such as "Rows and
 * history". Below 1024 px, `panelOpen` sets whether the side panel's dialog is open, and the button
 * and the dialog call `onPanelOpenChange` with each new open state. `current` is the editor that
 * the page shows. The layout sets `aria-current="page"` on that editor's link.
 */
type ExplorerLayoutProps = {
  current: "builder" | "sql";
  editor: React.ReactNode;
  actions: React.ReactNode;
  results: React.ReactNode;
  panel: React.ReactNode;
  panelLabel: string;
  panelOpen: boolean;
  onPanelOpenChange: (isOpen: boolean) => void;
};

/**
 * Renders the explorer page: a title row with the Builder and SQL links, then the editor, the
 * actions, and the results. At 1024 px and wider, the side panel is a column on the right. Below
 * 1024 px, a button at the end of the action row opens the panel in a modal dialog. `panelLabel`
 * is the button's text and the accessible name of the dialog and the column. The dialog is a
 * drawer on the right, or a sheet at the bottom below 640 px.
 */
export function ExplorerLayout({
  current,
  editor,
  actions,
  results,
  panel,
  panelLabel,
  panelOpen,
  onPanelOpenChange,
}: ExplorerLayoutProps): React.JSX.Element {
  // CSS can't turn focus trapping on or off, so React picks between the dialog and the docked
  // column.
  const docked = useMediaQuery("(width >= 1024px)");
  const drawer = useMediaQuery("(width >= 640px)");

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-x-6">
      <div className="flex min-w-0 flex-col">
        <div className="flex items-center justify-between gap-2 pb-4">
          <h1 className="text-xl font-semibold tracking-tight">Explore</h1>
          <nav aria-label="Editor" className="flex gap-1">
            {/* The page sets the current link, because a short link's URL contains neither editor's
                path. */}
            <Link
              // Ignores `?q=`, so the router doesn't also mark Builder on the SQL page.
              activeOptions={{ exact: true, includeSearch: false }}
              {...(current === "builder" && { "aria-current": "page" as const })}
              className={TAB_LINK}
              to="/explore"
            >
              Builder
            </Link>
            <Link
              {...(current === "sql" && { "aria-current": "page" as const })}
              className={TAB_LINK}
              to="/explore/sql"
            >
              SQL
            </Link>
          </nav>
        </div>
        <div className="border-t">{editor}</div>
        <div className="flex flex-wrap items-center gap-2 border-t py-2">
          {actions}
          {docked ? null : (
            <span className="flex flex-1 justify-end">
              <Sheet onOpenChange={onPanelOpenChange} open={panelOpen}>
                <SheetTrigger render={<Button variant="outline" />}>{panelLabel}</SheetTrigger>
                <SheetContent
                  aria-label={panelLabel}
                  className="overflow-auto p-4 data-[side=bottom]:h-[75dvh] sm:p-6"
                  side={drawer ? "right" : "bottom"}
                >
                  {panel}
                </SheetContent>
              </Sheet>
            </span>
          )}
        </div>
        <div className="border-t pt-3">{results}</div>
      </div>
      {docked ? (
        <aside aria-label={panelLabel} className="border-l pt-2 pl-4">
          {panel}
        </aside>
      ) : null}
    </div>
  );
}
