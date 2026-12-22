import { useEffect, useRef, useState } from "react";

// The child starts rendering 200 px before it scrolls into view, so the reader sees a finished
// chart.
const ROOT_MARGIN = "200px";

/** Resolves to the height to reserve and the child that renders once it nears the viewport. */
export type WhenVisibleProps = { height: number; children: React.ReactNode };

/**
 * Reserves `height` pixels and renders `children` the first time the reserved box comes within
 * 200 px of the viewport. After that it keeps `children` rendered. A chart is slow to draw, so a
 * page with many charts draws each one only when the reader scrolls near it.
 */
export function WhenVisible({ height, children }: WhenVisibleProps): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = box.current;

    if (visible || element === null) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          setVisible(true);
        }
      },
      { rootMargin: ROOT_MARGIN },
    );

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [visible]);

  return (
    // The page's CSP blocks inline style attributes in HTML but allows styles that React sets
    // through the DOM.
    <div ref={box} style={{ minHeight: height }}>
      {visible ? children : null}
    </div>
  );
}
