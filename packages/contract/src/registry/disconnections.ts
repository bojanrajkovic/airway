import { hourOfNight, night, seconds, session, ts } from "./columns.ts";
import { Granularity, metric, sql, time, type Dataset } from "./define.ts";

export const disconnections: Dataset = {
  name: "disconnections",
  description:
    "Each row is one stretch of time when the hose was off. airway treats the hose as off when the leak is at its highest value, 120 L/min, and the mask has almost no pressure.",
  grain: Granularity.TwoSeconds,
  columns: [
    night,
    ts("When the hose came off."),
    time("ended_at", "timestamp", "When the hose was back on, or when the recording ended."),
    session,
    hourOfNight,
    metric(
      "duration",
      seconds,
      "How long the hose was off.",
      sql`extract(epoch from ended_at - ts)::double precision`,
    ),
  ],
};
