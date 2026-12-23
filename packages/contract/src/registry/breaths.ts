import { FLOW, getStep } from "@airway/edf/airsense";
import { hourOfNight, night, seconds, segment, session, ts } from "./columns.ts";
import { Granularity, metric, type Dataset } from "./define.ts";
import { getDecimalsForStep } from "./units.ts";

// airway computes `amplitude` and `inspiratory_volume` from the flow signal, so both columns use the
// flow signal's decimals.
const flowDecimals = getDecimalsForStep(getStep(FLOW));

export const breaths: Dataset = {
  name: "breaths",
  description: "One row per breath that airway detects in the 25 Hz flow signal.",
  grain: Granularity.TwoSeconds,
  columns: [
    night,
    ts("When the in-breath starts."),
    session,
    segment,
    hourOfNight,
    metric(
      "duration",
      seconds,
      "Time from this breath's start to the next breath's start. A pause belongs to the breath before it.",
    ),
    metric(
      "amplitude",
      { unit: FLOW.unit, decimals: flowDecimals },
      "Peak-to-trough flow over the breath, in the flow signal's unit.",
    ),
    metric(
      "inspiratory_volume",
      { unit: "L", decimals: flowDecimals },
      "Air breathed in, summed from the in-breath's flow over time.",
    ),
  ],
};
