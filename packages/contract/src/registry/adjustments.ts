import { valuesOf } from "../enum.ts";
import { Adjustment } from "../derived/values.ts";
import { count, minutes, night } from "./columns.ts";
import { enumeration, Granularity, metric, type Dataset } from "./define.ts";

export const adjustments: Dataset = {
  name: "adjustments",
  description:
    "Each row is one adjustment that airway made to a night's AHI. Use a night's rows to see why ahi and adjusted_ahi differ in the nights dataset. A night without adjustments has no rows.",
  grain: Granularity.Night,
  columns: [
    night,
    enumeration(
      "adjustment",
      valuesOf(Adjustment),
      "Why airway adjusted the night's AHI. hose_disconnected means that airway excluded the apneas that the machine scored while the hose was off.",
    ),
    metric("events", count("events"), "How many events the adjustment excluded."),
    metric("minutes", minutes, "How much time the adjustment subtracted from the usage."),
  ],
};
