import { describe, expect, it } from "vitest";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { formatSessionLabel } from "../../src/waveform/sessions.ts";

const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-08T${time}Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });
const SESSIONS = [range("03:00:00", "05:00:00"), range("05:10:00", "09:00:00")];

describe("formatSessionLabel", () => {
  it("numbers the one session that the range overlaps, counting from 1", () => {
    expect(formatSessionLabel(SESSIONS, range("03:12:00", "03:17:00"))).toBe("Session 1");
    expect(formatSessionLabel(SESSIONS, range("05:00:00", "05:20:00"))).toBe("Session 2");
  });

  it("counts the sessions when the range overlaps more than one", () => {
    expect(formatSessionLabel(SESSIONS, range("04:55:00", "05:15:00"))).toBe("2 sessions");
  });

  it("returns null for a range between two sessions", () => {
    expect(formatSessionLabel(SESSIONS, range("05:02:00", "05:08:00"))).toBeNull();
  });
});
