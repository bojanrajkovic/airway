import { useEffect, useRef, useState } from "react";
import type { TimeRange } from "./extent.ts";
import { settleWindow } from "./moveWindow.ts";

// The hook reports a moved window after the window has stopped changing for this long. A zoom or
// a pan produces one report, at its end.
const SETTLE_MS = 200;

const sameRange = (a: TimeRange, b: TimeRange): boolean =>
  a.from.equals(b.from) && a.to.equals(b.to);

// `base` is null while the window is moving. After the window settles, `base` is the `range` that
// the hook had at that moment.
type Moved = { window: TimeRange; base: TimeRange | null };

/** Resolves to the window that the viewer shows and the function that moves it. */
export type LiveWindow = [window: TimeRange, move: (window: TimeRange) => void];

/**
 * Stores the window that the waveform viewer shows while the reader zooms or pans. `range` is the
 * stretch in the page's address, and `extent` is the night's extent.
 *
 * - The hook returns `range` until `move` is called.
 * - After a call to `move`, the hook returns the moved window at once. It returns each later moved
 *   window while the calls are less than 200 ms apart, even when `range` changes.
 * - After 200 ms without a call, the hook returns the last window as `settleWindow` rounds it, and
 *   calls `onSettle` with the rounded window. The caller writes the rounded window to the address.
 * - When `range` next changes, the hook returns the new `range`.
 */
export function useLiveWindow(
  range: TimeRange,
  extent: TimeRange,
  onSettle: (window: TimeRange) => void,
): LiveWindow {
  const [moved, setMoved] = useState<Moved | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The timer reads the `range` of the latest render, which can be newer than the `range` of the
  // render that called `move`.
  const latestRange = useRef(range);

  useEffect(() => {
    latestRange.current = range;
  }, [range]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const showsMoved = moved !== null && (moved.base === null || sameRange(moved.base, range));

  return [
    showsMoved ? moved.window : range,
    (window) => {
      setMoved({ window, base: null });

      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const settled = settleWindow(window, extent);

        setMoved({ window: settled, base: latestRange.current });
        onSettle(settled);
      }, SETTLE_MS);
    },
  ];
}
