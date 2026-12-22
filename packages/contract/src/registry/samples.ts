import { hourOfNight, night, segment, session, ts } from "./columns.ts";
import { Granularity, signal, type Dataset } from "./define.ts";

/** Lists the `samples` columns that ingest reads from PLD files. */
export const SAMPLE_SIGNALS = [
  signal("pld", "MaskPress.2s", "mask_pressure", "Pressure measured at the mask."),
  signal("pld", "Press.2s", "pressure", "Pressure that the machine delivers."),
  signal(
    "pld",
    "EprPress.2s",
    "epr_pressure",
    "Pressure after expiratory relief lowers it on the out-breath.",
  ),
  signal(
    "pld",
    "Leak.2s",
    "leak",
    "Air that leaks out anywhere other than the mask's built-in vent.",
  ),
  signal("pld", "RespRate.2s", "respiratory_rate", "Breaths per minute."),
  signal("pld", "TidVol.2s", "tidal_volume", "Air moved by one breath."),
  signal("pld", "MinVent.2s", "minute_ventilation", "Air moved per minute."),
  signal("pld", "Snore.2s", "snore", "The machine's snore index, 0 to 5."),
  signal(
    "pld",
    "FlowLim.2s",
    "flow_limitation",
    "How flattened the in-breath is, 0 (round) to 1 (flat).",
  ),
] as const;

/** Resolves to the names of the columns in `SAMPLE_SIGNALS`. */
export type SampleName = (typeof SAMPLE_SIGNALS)[number]["name"];

export const samples: Dataset = {
  name: "samples",
  description: "The machine's low-rate signals, one row per 2 seconds of therapy.",
  grain: Granularity.TwoSeconds,
  columns: [
    night,
    ts("When the 2 seconds start."),
    session,
    segment,
    hourOfNight,
    ...SAMPLE_SIGNALS,
  ],
};
