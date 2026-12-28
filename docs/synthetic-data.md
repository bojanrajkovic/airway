# Synthetic data

This page explains how airway generates the synthetic SD-card data for tests, screenshots, and local development. Every value, date, serial, and name here is invented.

## The AirSense 10's files

`@airway/edf/airsense` describes every EDF file type that the AirSense 10 writes. The reader and the generator both use it, so they share one description of the format. The details come from the headers of real files, and they're the same on every AirSense 10:

| File | Format | Record | What it holds |
|---|---|---|---|
| BRP | EDF | 60 s | 25 Hz flow and pressure |
| PLD | EDF | 60 s | Nine 2 s signals: pressures, leak, breathing rate, tidal volume, minute ventilation, snore, flow limitation |
| SAD | EDF | 60 s | Pulse and SpO2 at 1 Hz, all missing without a sensor |
| EVE | EDF+D | 0 s | The machine's events, one annotation per record |
| CSL | EDF+D | 0 s | Cheyne-Stokes periods |
| STR | EDF | 1 day | The daily summary, one record per day |

The generator also copies how the machine writes them:

- PLD and SAD files start 1 s after their BRP file.
- A night's first EVE file starts 3 to 35 s before the first BRP file, so event onsets count from the EVE file's own start.
- An event's onset in EVE is the time of its end. The machine writes a duration for apneas, and 0 for hypopneas and arousals.
- A CSL file from a night without Cheyne-Stokes breathing holds only a "Recording starts" annotation.
- When a mask-on happens before noon, the machine writes it to the previous day's STR.edf record. The night's own slot then has a mask-off but no mask-on.
- STR.edf's medians and leak percentiles match the 2 s PLD data. Its maxima and pressure statistics come from finer data, so the generator picks them at random near the 2 s values.

## Synthetic nights

`generateSyntheticNights` in `@airway/synthetic/model` builds the nights that everything else on this page starts from. The same options always produce the same nights:

```ts
const { nights, zone } = generateSyntheticNights({ seed: 7, nights: 30 });
// nights[0].night is 2030-01-07; nights[0].str["AHI"] is the machine's AHI for it.
// zone is America/Chicago, so the files' device clock runs at -06:00.
```

Each night has mask-on periods, recording segments, the events that the machine scores, and pauses in the flow. The pauses come in three kinds, so a detector can be tested against pauses that it should find and pauses that it should ignore:

| Kind | Length | In EVE? | What should flag it |
|---|---|---|---|
| `machine_apnea` | 10 to 30 s | yes | the machine |
| `pediatric` | 2 breaths to 10 s | no | only airway's pediatric step |
| `dip` | under 2 breaths | no | nothing |

The `disconnected-hose` edge case adds a two-minute `machine_apnea` and a fourth kind, `disconnection`. During a disconnection, the flow stops, `Leak.2s` is at its 2.00 L/s limit, and the mask pressure is near 0.

`patient` is `child` (the default) or `adult`. It selects the breathing rate, event rates, leak, settings, and the layout of the night:

| | Child | Adult |
|---|---|---|
| Mask-on periods | 1 to 10, or 11 to 20 on about 1 night in 6 | 1 to 6 |
| Gap between BRP files in one period | 5 to 120 s, mostly 30 to 90 s | 5 to 90 s |

STR.edf has slots for 10 periods. On a child's night with more than 10 periods, ingest rebuilds the later periods from BRP files, and joins files that are 90 s or less apart into one period. Some of the gaps between those files are shorter than 90 s and some are longer, so those nights also test the cases where ingest joins or splits files wrongly. An adult night fits in the 10 slots and has file gaps of 90 s or less, so ingest's sessions always match the night's periods.

## Edge cases

`cases` adds nights that are each built around one edge case. It's `"all"` or a list of names. It defaults to none, so tests get edge cases only when they ask, and the base nights are the same with or without them. A test that wants one case on its own passes `nights: 0`:

```ts
const { nights, zone } = generateSyntheticNights({
  seed: 7,
  nights: 0,
  cases: [EdgeCaseName.NoonEdge],
});
```

| Case | What it tests |
|---|---|
| `many-periods` | 13 mask-on periods, more than STR.edf's 10 slots, with gaps and events on both sides of ingest's 60 s and 90 s limits |
| `noon-edge` | A mask-on just before the night's noon |
| `sub-minute-period` | A mask-on period too short for a BRP file, which ingest drops |
| `folderless-day` | Use that only STR.edf records, because the night has no DATALOG folder |
| `unused-days` | Two unused days between two nights |
| `settings-change` | A setting that changes between two nights |
| `ahi-rounding` | An AHI that floating-point division gets wrong |
| `damaged-files` | Header-only, truncated, and miscounted files beside whole ones |
| `split-files` | A BRP file without a PLD, a PLD split in two, and several EVE files |
| `disconnected-hose` | Disconnections that cover all of an apnea, part of an apnea, a gap between files, and a break between sessions |
| `fall-back` | A night when the clocks go back, so 01:00 happens twice |
| `spring-forward` | A night when the clocks go forward, so there's no 02:00 |

`"all"` leaves out `fall-back` and `spring-forward`, because their dates depend on the time zone, and the generator can't build them for a zone without daylight saving time (DST). Ask for them by name in tests that bucket or format times.

## The CPAP data folder

`buildCpapData(nights, zone)` in `@airway/synthetic/cpap-data` returns the whole folder as a list of paths and bytes, laid out as on an SD card:

```
Identification.tgt
Identification.crc
STR.edf
DATALOG/
  20300107/                     the night
    20300107_213412_BRP.edf     the file's start on the device clock
    20300107_213412_BRP.crc
    20300107_213413_PLD.edf
    20300107_213413_PLD.crc
    ...
    20300108_013005_BRP.edf     started after midnight, still in the evening's folder
```

- `Identification.tgt` has the card's 16 `#KEY value` lines, each starting with CRLF and ending with LF. `#SRN` is the same serial as in the EDF headers, and `#PNA` is the model. The rest are placeholders.
- Every file in `DATALOG` has a `.crc` file beside it. A real card has one for only some files. [Checksums](ingest.md#checksums) describes the format.
- Only a night with a recording segment has a folder.

## Derived rows

`synthesize` returns the CPAP data folder and the rows that ingest should derive from it, as one list per derived table. Both come from the same nights, so a test that edits a night gets files and rows that agree:

```ts
const { nights, zone } = generateSyntheticNights({ seed: 7, nights: 10 });
const { files, rows } = synthesize(nights, zone, { patient: Patient.Child, arrivedAt });
// rows.nights[0].ahi_check is "match"; rows.samples holds one row per 2 s.
```

Ingest's tests import the files and compare the result with the rows. Ingest finds breaths with its own detector, so those tests allow small differences in each breath's start, amplitude, and volume. The other rows must match, except for the times that depend on when the import ran.

## Loading into Postgres

`loadDerived` in `@airway/synthetic/load` creates the derived tables and loads `synthesize`'s rows into them. A query test can build the nights it needs, edit them, and load them:

```ts
test("counts a night with 12 mask-on periods", async ({ databaseUrl }) => {
  const { nights, zone } = generateSyntheticNights({ seed: 3, nights: 60 });
  const busy = nights.filter((night) => night.periods.length > 10);
  const { rows } = synthesize(busy, zone, { patient: Patient.Child, arrivedAt });
  const client = new pg.Client(databaseUrl);
  await client.connect();

  try {
    await loadDerived(client, rows, { builtAt: arrivedAt });
    // ...query derived.nights
  } finally {
    await client.end();
  }
});
```

It runs in one transaction and rolls back on an error.

## pnpm synth

`pnpm synth` builds the generator into `packages/synthetic/dist/cli.js`, then runs it to write a CPAP data folder to disk, for local development and end-to-end tests:

```sh
pnpm synth --out /tmp/airway-cpap-data [--seed 1] [--nights 10] [--patient child|adult] \
  [--cases all|none|<name>,<name>...] [--time-zone America/Chicago]
```

It defaults to 10 child nights from seed 1, including any short or bad nights the model generates, followed by every edge case in `'all'`. `--cases` defaults to `all`, where `generateSyntheticNights` defaults to none, so local development and end-to-end tests always include the edge cases. Pass `none` for plain nights, or a list of case names, which can include the DST cases. `--time-zone` is the zone used for bedtimes, DST nights, and the device clock's offset. It defaults to America/Chicago, the zone in `.env.example`.

It prints the `AIRWAY_TIME_ZONE` that the server must use. With any other zone, the server imports the folder's nights at the wrong times. The `--out` folder must be empty or not exist yet, so synthetic files never mix with real files or with an older run's files.
