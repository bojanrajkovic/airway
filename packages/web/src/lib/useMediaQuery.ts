import { useSyncExternalStore } from "react";

/**
 * Returns whether `query`, such as `(width >= 1024px)`, matches, and re-renders the component when
 * the result changes.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);

      return () => {
        list.removeEventListener("change", onChange);
      };
    },
    () => matchMedia(query).matches,
  );
}
