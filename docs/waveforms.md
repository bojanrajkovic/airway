# Waveforms

The waveform viewer and how it reads windows of signal data.

The viewer and `waveform.window` aren't built yet. `@airway/contract/api/waveform` defines what the two waveform procedures take and return.

## Procedures

| Procedure | Takes | Returns |
|---|---|---|
| `waveform.window` | `{night, from, to, buckets}` | `WaveformData`: each signal's values over the window, and the events that overlap it |
| `waveform.night` | `{night}` | `WaveformOverview`: the whole-night strip, with sessions, the time ranges that have recordings, and events |

The viewer sets `buckets` to the plot's width in pixels, up to 4,000. It calls `waveform.window` again on each zoom or pan.

## Night overview

`waveform.night` returns what the strip above the plots shows for one night, read by `WaveformService.night` in `packages/server/src/waveform/waveform-service.ts`:

- `sessions`: each session's start and end, from `derived.sessions`.
- `segments`: the time ranges that the night's BRP files cover, from `derived.segments`. A session can include time that no file recorded, so the viewer can show waveforms only inside these ranges.
- `events`: every event of the night, with its type, its duration in seconds, and whether it fell outside every mask-on period.

Each list is in time order. The service reads all three in one transaction, so they come from the same import.

A night with no row in `derived.nights` returns `NOT_FOUND`. A night that has a row and no sessions returns three empty lists.

## Signals

The viewer plots the four signals in `WaveformData.signals`. Flow and pressure come from BRP files, sampled at 25 Hz. Leak and flow limitation come from PLD files, sampled every 2 s. The server returns each signal in its stored unit, split into one piece per recording file. A gap between files separates two pieces, so the plotted line breaks at the gap.

## Downsampling

`downsample` in `packages/server/src/waveform/downsample.ts` turns one file's samples for one signal into one piece. A piece's values are evenly spaced from its start time.

The window's length, the signal's sample rate, and `buckets` set how many samples a bucket holds. When a bucket would hold more than two samples, each point is the bucket's lowest and highest value (`kind: "range"`). When it would hold two or fewer, the points are the raw samples (`kind: "samples"`), so zooming in far enough shows single breaths. Each signal switches at its own zoom level. A 5-minute window at 1,000 buckets returns ranges for flow and raw samples for leak.

```
samples in the file:  0 1 2 3 4 5 6 7 8 9 10 11 ...     4 samples per bucket
bucket edges:         |       |       |         |
window:                     [from ......... to]
returned buckets:     |   0   |   1   |    2    |
```

Buckets are counted from the file's first sample, and the piece includes the whole of each bucket that the window touches. Two windows at the same zoom level therefore return the same values for the buckets they share, and the plotted band holds still while the reader pans. A range piece can have up to two buckets more than `buckets`.

A sample that the file marks as out of range is NaN. A bucket's lowest and highest value ignore NaN samples. Both are NaN when every sample in the bucket is NaN.
