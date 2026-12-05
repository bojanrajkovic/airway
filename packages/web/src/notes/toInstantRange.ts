import { nightOpens } from "@airway/contract/clock";
import { err, ok, type Result } from "neverthrow";

/**
 * Resolves to a clock time that doesn't exist on `date`, because the spring clock change skips
 * from `clocksFrom` to `clocksTo` that day.
 */
export type SkippedTime = {
  date: Temporal.PlainDate;
  time: Temporal.PlainTime;
  clocksFrom: Temporal.PlainTime;
  clocksTo: Temporal.PlainTime;
};

/** Resolves to the start and end of a note's time range. */
export type InstantRange = { startsAt: Temporal.Instant; endsAt: Temporal.Instant };

/**
 * Resolves to the reason that `toInstantRange` can't build a range. For a skipped time, `field`
 * is the field that contains the skipped time. For a To after the last night's close, `closes` is
 * the instant the next night opens.
 */
export type RangeError =
  | { kind: "to_before_from" }
  | { kind: "to_after_close"; closes: Temporal.Instant }
  | ({ kind: "skipped_time"; field: "from" | "to" } & SkippedTime);

/**
 * Returns the instant of `time` on `date` in `zone`. Returns a `SkippedTime` error for a time in
 * the skipped hour of the spring clock change. In the repeated hour of the autumn change, it
 * returns the first occurrence.
 */
function wallInstant(
  date: Temporal.PlainDate,
  time: Temporal.PlainTime,
  zone: string,
): Result<Temporal.Instant, SkippedTime> {
  const wall = date.toPlainDateTime(time);
  const zoned = wall.toZonedDateTime(zone);

  // Temporal moves a skipped time past the gap, so converting back returns a different clock time.
  if (zoned.toPlainDateTime().equals(wall)) {
    return ok(zoned.toInstant());
  }

  // getTimeZoneTransition("previous") excludes a transition at its starting instant. `zoned`
  // can fall exactly on that transition, so the search starts 1 ns later.
  const change = zoned.add({ nanoseconds: 1 }).getTimeZoneTransition("previous");
  const before = change?.subtract({ nanoseconds: 1 }).offset ?? zoned.offset;

  return err({
    date,
    time,
    clocksFrom: change?.toInstant().toZonedDateTimeISO(before).toPlainTime() ?? time,
    clocksTo: change?.toPlainTime() ?? zoned.toPlainTime(),
  });
}

/**
 * Returns the instant of the home-zone clock time `time` during `night`. It places the time on the
 * night's date when the resulting instant is at or after the night opens, and on the next day
 * otherwise. Returns a `SkippedTime` error when the spring clock change skips the time on that
 * date.
 */
export function placeTime(
  night: Temporal.PlainDate,
  time: Temporal.PlainTime,
  zone: string,
): Result<Temporal.Instant, SkippedTime> {
  const sameDay = night.toPlainDateTime(time).toZonedDateTime(zone).toInstant();
  const date =
    Temporal.Instant.compare(sameDay, nightOpens(night, zone)) >= 0
      ? night
      : night.add({ days: 1 });

  return wallInstant(date, time, zone);
}

/** Resolves to a note's nights and the clock times of its time range. */
export type TimeRangeInput = {
  firstNight: Temporal.PlainDate;
  lastNight: Temporal.PlainDate | null;
  from: Temporal.PlainTime;
  to: Temporal.PlainTime;
};

/**
 * Returns the instants of a note's time range. `placeTime` places `from` during the first night and
 * `to` during the last night, or the first night when the note has one night. When `to` is before
 * `from`, `toInstantRange` moves `to` a day later, so a range such as 22:00 to 12:00 in winter can
 * end at the last night's close. It returns `to_after_close` when `to`, moved or not, is after the
 * close, which is when the next night opens. It returns `to_before_from` when `to` and `from`
 * resolve to the same instant.
 */
export function toInstantRange(
  { firstNight, lastNight, from, to }: TimeRangeInput,
  zone: string,
): Result<InstantRange, RangeError> {
  const last = lastNight ?? firstNight;
  const skipped =
    (field: "from" | "to") =>
    (time: SkippedTime): RangeError => ({ kind: "skipped_time", field, ...time });

  return placeTime(firstNight, from, zone)
    .mapErr(skipped("from"))
    .andThen((startsAt) =>
      placeTime(last, to, zone)
        .mapErr(skipped("to"))
        .andThen((placed): Result<InstantRange, RangeError> => {
          if (placed.equals(startsAt)) {
            return err({ kind: "to_before_from" });
          }

          // Moving `to` a day later always puts it after `from`, because both times fall within a
          // day of the first night's opening.
          const endsAt =
            Temporal.Instant.compare(placed, startsAt) > 0
              ? placed
              : placed.toZonedDateTimeISO(zone).add({ days: 1 }).toInstant();
          const closes = nightOpens(last.add({ days: 1 }), zone);

          return Temporal.Instant.compare(endsAt, closes) <= 0
            ? ok({ startsAt, endsAt })
            : err({ kind: "to_after_close", closes });
        }),
    );
}
