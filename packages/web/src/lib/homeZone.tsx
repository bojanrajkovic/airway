import type { AppStatus } from "@airway/contract/api/status";
import { createContext, use } from "react";

/**
 * Provides the home time zone, such as `America/New_York`, to `useHomeZone` in its children.
 * Render it as `<HomeZoneProvider value={timeZone}>`.
 */
export const HomeZoneProvider = createContext<AppStatus["timeZone"] | null>(null);

/**
 * Returns the home time zone from the nearest `HomeZoneProvider`. `AppShell` wraps every page
 * in a `HomeZoneProvider`, so the hook throws only for a component rendered outside `AppShell`.
 */
export function useHomeZone(): AppStatus["timeZone"] {
  const zone = use(HomeZoneProvider);

  if (zone === null) {
    throw new Error("useHomeZone needs a HomeZoneProvider above it");
  }

  return zone;
}
