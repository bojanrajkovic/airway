import { valuesOf } from "../enum.ts";
import { Adjustment, EventSource, EventType } from "../derived/values.ts";
import { hourOfNight, night, seconds, session, ts } from "./columns.ts";
import { dimension, enumeration, Granularity, metric, type Dataset } from "./define.ts";

export const events: Dataset = {
  name: "events",
  description: "One row per breathing event the machine flagged.",
  grain: Granularity.TwoSeconds,
  columns: [
    night,
    ts(
      "When the event started. For an event with an empty duration, such as a hypopnea, it's when the event ended.",
    ),
    session,
    hourOfNight,
    enumeration("type", valuesOf(EventType), "What kind of event it is."),
    enumeration(
      "source",
      valuesOf(EventSource),
      "Whether the machine (resmed) or airway scored the event.",
    ),
    dimension(
      "outside_mask_on",
      "boolean",
      "True when the event falls outside every mask-on period and airway assigned it to the nearest period.",
    ),
    enumeration(
      "excluded_by",
      valuesOf(Adjustment),
      "The adjustment that excluded the event from the night's adjusted AHI. The column is empty when no adjustment excluded the event.",
    ),
    metric(
      "duration",
      seconds,
      "How long the event lasted. The duration is empty for hypopneas and arousals because the machine doesn't time them.",
    ),
  ],
};
