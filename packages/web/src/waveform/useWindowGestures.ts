import { useGesture } from "@use-gesture/react";
import { useEffect, useRef } from "react";
import type { TimeRange } from "./extent.ts";
import { instantAt, panWindow, moveWindowByWheel, zoomWindow } from "./moveWindow.ts";

// A pinch zooms the window that the lanes showed when the pinch started, around the time that was
// then between the two fingers.
type PinchStart = { window: TimeRange; anchor: Temporal.Instant };

/**
 * Moves the waveform viewer's window with the gestures on one element. Returns the ref to attach
 * to that element, which must be as wide as the lanes' time axis.
 *
 * - The wheel zooms and pans as `moveWindowByWheel` describes. The page doesn't scroll while the
 *   pointer is over the element.
 * - A pinch with two fingers zooms around the time between them.
 * - A horizontal drag with one finger pans. The hook ignores a mouse drag, because a mouse drag
 *   selects a time range.
 *
 * For each gesture event, the hook calls `onMove` with the next window, which is inside `extent`.
 * The element needs `touch-action: pan-y`, so that the browser scrolls the page for a vertical drag
 * and sends the other touches to this hook.
 */
export function useWindowGestures(
  window: TimeRange,
  extent: TimeRange,
  onMove: (window: TimeRange) => void,
): React.RefObject<HTMLDivElement | null> {
  const target = useRef<HTMLDivElement>(null);
  // Two events can arrive before React renders the first event's window, so each event starts from
  // the window that the previous event produced.
  const latest = useRef(window);

  useEffect(() => {
    latest.current = window;
  }, [window]);

  const move = (next: TimeRange): void => {
    latest.current = next;
    onMove(next);
  };

  const getBounds = (): DOMRect =>
    target.current?.getBoundingClientRect() ?? new DOMRect(0, 0, 1, 1);

  useGesture(
    {
      onWheel: ({ event, delta: [dx, dy] }) => {
        const { left, width } = getBounds();

        event.preventDefault();
        move(
          moveWindowByWheel(
            latest.current,
            {
              dx,
              dy,
              shiftKey: event.shiftKey,
              ctrlKey: event.ctrlKey,
              share: (event.clientX - left) / width,
            },
            width,
            extent,
          ),
        );
      },
      onDrag: ({ event, delta: [dx], pinching, cancel }) => {
        if (pinching === true) {
          cancel();
        } else if (event instanceof PointerEvent && event.pointerType === "touch") {
          const { from, to } = latest.current;
          const length = to.epochMilliseconds - from.epochMilliseconds;

          move(panWindow(latest.current, (-dx / getBounds().width) * length, extent));
        }
      },
      onPinch: ({ origin: [x], movement: [scale], first, memo }): PinchStart => {
        const { left, width } = getBounds();
        const start: PinchStart =
          first || memo === undefined
            ? { window: latest.current, anchor: instantAt(latest.current, (x - left) / width) }
            : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the library types `memo` as any
              (memo as PinchStart);

        move(zoomWindow(start.window, start.anchor, 1 / scale, extent));

        return start;
      },
    },
    {
      target,
      // A passive listener can't stop the page from scrolling on a wheel event.
      eventOptions: { passive: false },
      // Without pointer capture, the chart inside the element still receives pointer events while a
      // mouse button is down.
      drag: { axis: "x", filterTaps: true, pointer: { capture: false } },
      pinch: { pinchOnWheel: false },
    },
  );

  return target;
}
