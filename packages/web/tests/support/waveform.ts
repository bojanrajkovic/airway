import type { WaveformOverview } from "@airway/contract/api/waveform";
import { EventType } from "@airway/contract/derived/values";
import type { TimeRange } from "../../src/waveform/extent.ts";

/** Returns the instant of a clock time, such as `03:12:00`, on 2030-01-08 in America/New_York. */
export const at = (time: string): Temporal.Instant =>
  Temporal.Instant.from(`2030-01-08T${time}-05:00`);

/** Returns the stretch between two clock times on 2030-01-08. */
export const stretch = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });

/**
 * Describes a synthetic night with two sessions. The second session's recording has a gap from
 * 03:50 to 03:58.
 */
export const OVERVIEW: WaveformOverview = {
  night: Temporal.PlainDate.from("2030-01-07"),
  sessions: [stretch("00:40:00", "02:30:00"), stretch("02:45:00", "06:50:00")],
  segments: [
    stretch("00:40:00", "02:30:00"),
    stretch("02:45:00", "03:50:00"),
    stretch("03:58:00", "06:50:00"),
  ],
  events: [
    { ts: at("03:13:10"), type: EventType.ObstructiveApnea, duration: 14, outsideMaskOn: false },
    { ts: at("03:15:30"), type: EventType.Hypopnea, duration: null, outsideMaskOn: false },
  ],
};
