import type { AppStatus } from "@airway/contract/api/status";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TAB_LINK } from "../components/tabLink.ts";
import { HomeZoneProvider } from "../lib/homeZone.tsx";

/**
 * Resolves to the page to render in `<main>` and the status that the header and the page use.
 * `status` is null while `app.status` loads and when it fails.
 */
type AppShellProps = {
  status: Pick<AppStatus, "displayName" | "deviceModel" | "timeZone"> | null;
  children: React.ReactNode;
};

/**
 * Renders the page header and then the page in `<main>`. The header shows the app name, the
 * display name and device model, and links to Trends, Explore, and Notes. Before the first import,
 * `deviceModel` is null and the header shows only the display name. With a null `status`, the
 * header shows the app name and the links. The link to the current page has
 * `aria-current="page"`. A skip link appears when it has keyboard focus and moves focus to
 * `<main>`. `AppShell` wraps the page in `HomeZoneProvider`, so the page can read the home time
 * zone with `useHomeZone`. The zone is null when `status` is null. `AppShell` renders the toasts
 * after `<main>`, so every page can show a toast.
 */
export function AppShell({ status, children }: AppShellProps): React.JSX.Element {
  return (
    <div className="relative px-4 pb-6 text-sm sm:px-6">
      <a
        className={cn(
          buttonVariants({ variant: "outline" }),
          "absolute top-1 left-4 z-10 not-focus:sr-only sm:left-6",
        )}
        href="#content"
      >
        Skip to content
      </a>
      <header className="flex h-12 items-center justify-between gap-2 border-b">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-base font-semibold tracking-tight">airway</span>
          {status === null ? null : (
            <span className="truncate text-xs text-muted-foreground">
              {status.deviceModel === null
                ? status.displayName
                : `${status.displayName} · ${status.deviceModel}`}
            </span>
          )}
        </div>
        <nav aria-label="Main" className="flex shrink-0 gap-1">
          <Link className={TAB_LINK} to="/trends">
            Trends
          </Link>
          <Link className={TAB_LINK} to="/explore">
            Explore
          </Link>
          <Link className={TAB_LINK} to="/notes">
            Notes
          </Link>
        </nav>
      </header>
      {/* tabIndex lets the skip link move focus here. The skip link focuses <main> only to move
          the reading position, so <main> hides the focus ring. */}
      <main className="pt-4 outline-none" id="content" tabIndex={-1}>
        <HomeZoneProvider value={status?.timeZone ?? null}>{children}</HomeZoneProvider>
      </main>
      <Toaster />
    </div>
  );
}
