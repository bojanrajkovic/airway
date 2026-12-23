import { EventType } from "@airway/contract/derived/values";
import { formatValueLabel } from "../lib/valueLabels.ts";

// Every size is in pixels.
const MIN_WIDTH = 2;
// The space between a label and each side of its rectangle.
const LABEL_PADDING = 3;

const ABBREVIATIONS: Partial<Record<string, string>> = {
  [EventType.ObstructiveApnea]: "OA",
  [EventType.CentralApnea]: "CA",
  [EventType.UnclassifiedApnea]: "UA",
  [EventType.Hypopnea]: "H",
};

/** Resolves to the left edge and the width of an event's rectangle in the event band, in pixels. */
type BandSpan = { x: number; width: number };

/**
 * Returns the left edge and the width of an event's rectangle in the event band. `start` and `end`
 * are the pixel positions of the event's start and end, and the plot runs from 0 to `plotWidth`.
 * The rectangle covers the part of the event that is inside the plot. It's at least 2 pixels wide,
 * so an event shows as a tick when the window is long or the event has no duration.
 */
export function getBandSpan(start: number, end: number, plotWidth: number): BandSpan {
  const left = Math.max(start, 0);
  const width = Math.max(Math.min(end, plotWidth) - left, MIN_WIDTH);

  return { x: Math.min(left, plotWidth - width), width };
}

/**
 * Returns the label inside an event's rectangle, which is `width` pixels wide. The label is the
 * event type's name when the name fits, or the type's abbreviation, such as `OA`, when only the
 * abbreviation fits. Otherwise the label is empty. `measure` returns a text's width in pixels.
 */
export function fitBandLabel(
  type: string,
  width: number,
  measure: (text: string) => number,
): string {
  const room = width - 2 * LABEL_PADDING;

  return (
    [formatValueLabel(type), ABBREVIATIONS[type]].find(
      (text) => text !== undefined && measure(text) <= room,
    ) ?? ""
  );
}
