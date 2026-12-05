import type { AppStatus } from "@airway/contract/api/status";
import { createLink } from "@tanstack/react-router";
import { HomeZoneProvider } from "../lib/homeZone.tsx";
import { Link } from "../ui/aria/Link.tsx";
import { AppToastRegion } from "../ui/aria/Toast.tsx";
import styles from "./AppShell.module.css";

const NavLink = createLink(Link);

/**
 * Resolves to the page to render in `<main>` and the status that the header and the page use.
 * `status` is null while `app.status` loads and when it fails.
 */
export type AppShellProps = {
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
 * zone with `useHomeZone`. The zone is null when `status` is null. `AppShell` renders the toast
 * region after `<main>`, so every page can show a toast.
 */
export function AppShell({ status, children }: AppShellProps): React.JSX.Element {
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#content">
        Skip to content
      </a>
      <header className={styles.header}>
        <div className={styles.identity}>
          <span className={styles.appName}>airway</span>
          {status === null ? null : (
            <span className={styles.device}>
              {status.deviceModel === null
                ? status.displayName
                : `${status.displayName} · ${status.deviceModel}`}
            </span>
          )}
        </div>
        <nav aria-label="Main" className={styles.nav}>
          <NavLink className={styles.navLink} to="/trends">
            Trends
          </NavLink>
          <NavLink className={styles.navLink} to="/explore">
            Explore
          </NavLink>
          <NavLink className={styles.navLink} to="/notes">
            Notes
          </NavLink>
        </nav>
      </header>
      {/* tabIndex lets the skip link move focus here. */}
      <main className={styles.main} id="content" tabIndex={-1}>
        <HomeZoneProvider value={status?.timeZone ?? null}>{children}</HomeZoneProvider>
      </main>
      <AppToastRegion />
    </div>
  );
}
