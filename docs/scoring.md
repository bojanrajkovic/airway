# Scoring

This page describes how airway computes and labels its numbers.

## Rule sets

The AASM (American Academy of Sleep Medicine) has different scoring rules for children and adults. airway picks a rule set for each night from the patient's birth date:

- It picks **pediatric** before the night of the 18th birthday, and **adult** from that night on.
- With `AIRWAY_ADULT_RULES_FROM_13=true`, it picks **adult** from the night of the 13th birthday, as the AASM allows for ages 13 to 17.

In non-leap years, a 29 February birthday falls on 28 February.

## Night rows

A night's row in `nights` holds STR.edf's values for the day unchanged, beside the columns that airway computes. Some of those columns need explaining:

- `expected_sessions` is half of STR.edf's `MaskEvents`, rounded down, because the machine counts each mask-on and each mask-off.
- `session_count_approximate` is true when the session count differs from half of `MaskEvents`. It's always true when `MaskEvents` is odd.
- `longest_stretch` is the longest session in minutes, or 0 on a night with no sessions.
- `events_outside_mask_on` counts the events that fall more than 60 s outside every session.

## The AHI check

The AHI (apnea-hypopnea index) is the number of apneas and hypopneas per hour of mask-on time. STR.edf stores the machine's AHI for each night to one decimal place. airway computes its own AHI from the night's events, compares it with the machine's, and stores the outcome in `nights.ahi_check`:

1. For a night with no usage, the check returns `no_usage`.
2. airway counts hypopneas and obstructive, central, and unclassified apneas, including those outside mask-on time. It skips arousals and `other` events.
3. airway's index in tenths is `600 × events ÷ usage`, rounded down. STR.edf's `Duration` signal stores usage (mask-on time) in whole minutes, so both operands are integers.
4. STR.edf stores the machine's AHI in 0.1 steps, so airway rounds it to tenths to drop float noise.
5. The check returns `match` when the two values are equal. It returns `mismatch` when they differ or when STR.edf has no machine AHI.

Floating-point division can return a value just under the exact result. 18 events in 400 minutes is exactly 27 tenths, but `18 / 400 × 60` in floating point is 2.6999…, which rounds down to 26 tenths. Multiplying by 600 before dividing keeps the math in integers.

The check returns both values on a mismatch, so ingest can log them.

## The adjusted AHI

The machine keeps recording when its hose comes off. It can't measure breathing through an open hose, so it scores apneas whether or not the patient is breathing. The adjusted AHI leaves those apneas out. It isn't a clinical score, so airway always labels it "adjusted".

### Disconnections

A disconnection is a run of consecutive 2 s samples with at least 6 s of recorded time. Every sample in the run meets both conditions:

- `Leak.2s` is 2.00 L/s (120 L/min), the highest value that the signal can store.
- `MaskPress.2s` is below 2 cmH₂O. The machine's minimum pressure is 4 cmH₂O.

airway checks the pressure too, because a bad mask seal can raise the leak to its limit while the mask still has pressure. The machine can treat the patient in that state.

The machine stops recording between two files. When the hose is off at the end of one file and at the start of the session's next file, the gap is part of the disconnection. The gap can be at most 5 minutes, because a longer gap can come from a file that airway couldn't read. Disconnections in different sessions stay separate.

Each disconnection has a row in the `disconnections` table.

### Excluded apneas

airway excludes one of the machine's apneas when the hose was off for at least half of it. The calculation uses only the parts of the apnea that have samples or are in a disconnection, because airway can't tell whether the hose was on during the rest. An event without a duration, such as a hypopnea, always counts.

These events also count:

- A long apnea with no leak and steady pressure, because a blocked hose and a severe obstruction look the same in the signals.
- An apnea near a mask-off, or just after the hose is reconnected.
- An apnea while the patient was awake, because the machine doesn't record sleep.

### Adjusted usage and AHI

`nights.adjusted_usage` is the machine's usage minus the disconnected time inside sessions. `nights.adjusted_ahi` is the number of apneas and hypopneas that still count, divided by the hours of adjusted usage. airway rounds it down to tenths, like the machine's AHI. On a night without disconnections, both equal the machine's numbers.

`events.excluded_by` is the adjustment that excluded the event. The `adjustments` table has one row for each adjustment on a night, with the number of events it excluded and the minutes it subtracted.

`adjusted_ahi` and `adjusted_usage` are null on a night when:

- `ahi_check` isn't `match`, because airway's events don't explain the machine's AHI.
- The disconnected time leaves less than a minute of usage.
- The night has only the machine's daily summary.

The 6 s minimum, the 2 cmH₂O limit, the one-half limit, the 5-minute limit, and the one-minute limit are airway's own choices. No clinical guide defines them.

## Why airway's numbers can differ from OSCAR's

airway shows the machine's own nightly numbers from STR.edf: usage, the AHI and its parts, and the leak and pressure percentiles. [OSCAR](https://www.sleepfiles.com/OSCAR/) (Open Source CPAP Analysis Reporter) recomputes them from the event and signal files, over sessions it builds itself. The two can round differently, split sessions differently, and count events differently, so a night can show different numbers in each.

## derived_version

Every change to how airway derives its tables raises `derived_version`. The table below lists each version, what changed, and which numbers move.

| Version | What changed |
|---|---|
| 1 | The first tables: the machine's `STR.edf` statistics and events, sessions and segments, 2 s samples, and breaths. [Data model](data-model.md#derived-tables) lists them |
| 2 | `nights` includes days that have usage in STR.edf and no detail files. This changes the weekly and monthly values that include those days |
| 3 | `nights` has the adjusted AHI and usage, and `events` has `excluded_by`. The `disconnections` and `adjustments` tables are new. The machine's numbers don't change |
