import { useCallback, useState } from "react";

/** Resolves to the ref to attach to an element and the height in pixels to give that element. */
export type FillHeight<E extends Element> = [
  ref: (element: E | null) => (() => void) | undefined,
  height: number,
];

/**
 * Returns the height that makes the page end at the bottom of the window. That height is the
 * window's height minus the height of everything on the page outside the element that has `ref`.
 * When that height is less than `base`, the hook returns `base` and the page scrolls. The hook
 * measures again when the page's content or the window changes size.
 */
export function useFillHeight<E extends Element>(base: number): FillHeight<E> {
  const [room, setRoom] = useState(0);
  const ref = useCallback((element: E | null) => {
    if (element === null) {
      return undefined;
    }

    const measure = (): void => {
      const rest =
        document.body.getBoundingClientRect().height - element.getBoundingClientRect().height;

      // Rounds down so a fraction of a pixel doesn't add a scrollbar.
      setRoom(Math.floor(window.innerHeight - rest));
    };

    // Observes the body, because its height changes when content above or below the element
    // changes.
    const observer = new ResizeObserver(measure);

    observer.observe(document.body);
    window.addEventListener("resize", measure);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return [ref, Math.max(base, room)];
}
