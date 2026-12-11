import { useCallback, useState } from "react";

// The hook returns a new width after the width has stopped changing for this long. A drag of the
// browser window's edge produces one new width, at the end of the drag.
const SETTLE_MS = 200;

/** Resolves to the ref to attach to an element and the element's width in whole pixels. */
export type ElementWidth<E extends Element> = [
  ref: (element: E | null) => (() => void) | undefined,
  width: number | null,
];

/**
 * Measures the content width of the element that has `ref`. The width is null until the first
 * measurement. The hook returns each later width after the width has stopped changing for 200 ms.
 */
export function useElementWidth<E extends Element>(): ElementWidth<E> {
  const [width, setWidth] = useState<number | null>(null);
  const ref = useCallback((element: E | null) => {
    if (element === null) {
      return undefined;
    }

    let timer: ReturnType<typeof setTimeout> | undefined = undefined;
    let measured = false;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries.at(-1)?.contentRect.width ?? 0);

      clearTimeout(timer);

      if (measured) {
        timer = setTimeout(() => {
          setWidth(next);
        }, SETTLE_MS);
      } else {
        measured = true;
        setWidth(next);
      }
    });

    observer.observe(element);

    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  return [ref, width];
}
