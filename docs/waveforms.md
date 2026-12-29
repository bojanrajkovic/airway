# Waveforms

This page describes the waveform viewer and how it reads windows of signal data. A window is the stretch of a night that the viewer shows.

## The viewer's route

`/waveform/$night/$from/$to` opens the viewer at one window of a night.

```mermaid
flowchart TD
  url["/waveform/$night/$from/$to"] --> parse{"a date and two instants,<br/>from before to?"}
  parse -- no --> missing["Page not found"]
  parse -- yes --> night["waveform.night"]
  night -- NOT_FOUND --> missing
  night --> clamp{"is the window inside the night,<br/>on whole seconds?"}
  clamp -- no --> redirect["replace the address with a window that is"]
  redirect --> url
  clamp -- yes --> view["the viewer"]
```

The night runs from the start of its first session or recording to the end of its last. The route shortens a longer window to fit the night, so a link from noon to noon opens the whole night. It replaces the address instead of adding a history entry, so Back leaves the viewer.

## Links

The web app and the server both link to the viewer. They build the path, `/waveform/<night>/<from>/<to>`, with the contract's `buildWaveformLink`, so every link has the same form: the night as a date, and the two times in UTC. MCP's [`open_waveform`](mcp.md#tools) returns such a link to an agent.

## What the viewer requests

The viewer sends two requests for a night, and it draws every zoom and pan from their responses.

| Request | Returns |
|---|---|
| `waveform.night` with `{night}` | The night's sessions, the time ranges that have recordings, the disconnections, and the events |
| `GET /recordings/<night>` | The night's [recording files](#recording-files), which the browser decodes and [downsamples](#downsampling) |

## Loading a night

The browser loads a night's recording files once and builds every window from them.

```mermaid
flowchart TD
  l["Route loader: start GET /recordings/&lt;night&gt;<br>and fetch waveform.night"]
  l --> f["read each file of the response"]
  f --> h["parse the header and keep the bytes of the records"]
  h -->|"the file can't be read,<br>or lacks a signal that the viewer plots"| e[The load fails]
  h --> w["for every window: decode the samples it needs,<br>downsample them, and convert them to display units"]
```

The browser keeps the files' bytes and decodes a sample only when a window reads it. One unreadable file fails the whole load, and the viewer shows the error and a Retry button in place of the signals.

## Recording files

`GET /recordings/<night>` returns the night's BRP files, which hold flow and pressure, and its PLD files, which hold leak and flow limitation. The server sends each file whole, as it is in the CPAP data folder. The browser decodes it with `@airway/edf`, the package that ingest uses, so the viewer and the derived tables read a file the same way.

An import can replace a night's files at any time. The browser therefore stores the response and asks the server on every load whether it's still current. For an unchanged night, the server checks the version in the database and responds without reading a file.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  B->>S: GET /recordings/2030-01-07
  S-->>B: 200 with the files and their version
  Note over B: Stores the response
  B->>S: The same request, with the stored version
  S->>S: Compare it with the version in the database
  S-->>B: 304 Not Modified
  Note over B: Uses the stored files
```

The server responds with 412 when a file is gone or its size differs from its size at import. It then logs a warning, "recording file is gone, or its size changed since its import", with the file's path. A changed file needs no action, because the next import reads it again. A night [keeps its rows](ingest.md#planning) when a file leaves the folder, so the server keeps responding with 412 until the file is back.

## The moving window

Gestures on the lanes, the buttons above them, and the whole-night strip under them all move the same window.

```mermaid
sequenceDiagram
  participant G as Gesture, button, or strip
  participant V as Viewer
  participant N as Loaded night
  participant A as Address
  loop each move
    G->>V: the next window
    V->>N: read the window's signals
    N-->>V: signals to draw
  end
  Note over V: 200 ms without a move
  V->>A: replace the window in the address, in whole seconds
```

The viewer handles a move without a request, because the night is already in the browser. It replaces the address 200 ms after the last move, so a link copied from the address opens the same window.

## Lanes

The viewer draws one lane per signal over a shared time axis. A lane's y axis has the same range in every window, so a line's height always means the same value.

A value outside the range widens the axis on that value's side by whole steps. The flow lane widens both sides by the same amount, so zero stays in the middle.

## Recording gaps and disconnections

The viewer shades the lanes over each part of the night that's missing a recording. The machine can still score an event in that part, and the shading shows the reader why the event has no signal around it.

The viewer draws diagonal lines behind the signals wherever the hose was [disconnected](scoring.md#the-adjusted-ahi). The signals stay visible, so a reader can check the leak and pressure values that airway used to detect the disconnection.

The viewer labels a shaded or lined area when the label fits, and the tooltip shows the area's start and end times.

In the event band, an event that the adjusted AHI excludes is an outline, and every other event is a filled rectangle. When an excluded event is too narrow for an outline, as it is on a whole night, it's a tick half as tall as the others. The tooltip and the "Events in view" table add "hose disconnected" to an excluded event.

## Downsampling

A window can hold many more samples than the page has pixels, so the viewer splits it into one bucket per pixel of the page's width. For each bucket, it draws the lowest and the highest value. An average would hide a short peak.

When a bucket would hold two samples or fewer, the viewer draws the raw samples, so zooming in far enough shows single breaths. Flow has 50 samples for each leak sample, so the two switch at different zoom levels.

```
samples in the file:  0 1 2 3 4 5 6 7 8 9 10 11 ...     4 samples per bucket
bucket edges:         |       |       |         |
window:                     [from ......... to]
returned buckets:     |   0   |   1   |    2    |
```

Buckets are counted from the file's first sample, and the result includes the whole of each bucket that the window touches. Two windows at the same zoom level therefore have the same values for the buckets that they share, so the line keeps its shape while the reader pans.

Each recording file is downsampled on its own, so a signal's line breaks at the gap between two files.
