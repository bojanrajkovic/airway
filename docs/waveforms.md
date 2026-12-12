# Waveforms

The waveform viewer and how it reads windows of signal data.

## The viewer's route

`/waveform/$night/$from/$to` opens the viewer at a stretch of one night. `night` is a date, and `from` and `to` are instants with `Z` or an offset. The code lives in `packages/web/src/waveform/`.

```mermaid
flowchart TD
  url["/waveform/$night/$from/$to"] --> parse{"parseWaveformParams:<br/>a date, two instants, from before to?"}
  parse -- no --> missing["Page not found"]
  parse -- yes --> night["waveform.night"]
  night -- NOT_FOUND --> missing
  night --> clamp{"clampRange: is the stretch<br/>inside the night, on whole seconds?"}
  clamp -- no --> redirect["replace the address with the clamped stretch"]
  redirect --> url
  clamp -- yes --> view["WaveformView"]
```

The night's extent runs from its first session or recording to its last (`nightExtent`). `clampRange` rounds the stretch's start down and its end up to whole seconds, and then cuts the stretch to the extent, so a link from noon to noon opens the whole night. When no part of the stretch is inside the extent, `clampRange` returns the whole extent. The route replaces the address instead of adding a history entry, so Back leaves the viewer.

`WaveformView` shows the night as the heading, and beside it the session and the stretch's times in the home zone. `sessionLabel` returns the session part of that line:

- "Session 2" when the stretch overlaps only the night's second session
- "2 sessions" when the stretch overlaps two sessions
- null when the stretch overlaps no session, so the line shows only the times

"Copy link" copies the address of the night and stretch. One line lists each part of the stretch that no recording covers (`gapsIn`). Under that line, `WaveformLanes` draws the stretch's [lanes](#lanes) once the page has [loaded the window](#loading-a-window). For a night without sessions or recordings, the viewer shows "No recordings for this night".

## Procedures

`@airway/contract/api/waveform` defines what the two waveform procedures take and return.

| Procedure | Takes | Returns |
|---|---|---|
| `waveform.window` | `{night, from, to, buckets}` | `WaveformData`: each signal's values over the window, and the events that overlap it |
| `waveform.night` | `{night}` | `WaveformOverview`: the whole-night strip, with sessions, the time ranges that have recordings, and events |

The viewer sets `buckets` to the page's width in pixels, up to 4,000. It calls `waveform.window` again when it shows a different window or the width changes ([Loading a window](#loading-a-window)).

## Links

`waveformLink({night, from, to})` in `@airway/contract/api/waveform` returns the viewer's path for a stretch of one night: `/waveform/<night>/<from>/<to>`, with the night as a date and the two instants in UTC. The server and the web app both build their links with it.

`WaveformService.open` returns that path on the app's public URL for the `open_waveform` tool ([MCP](mcp.md#open_waveform)). It returns `unrecorded` when none of the night's segments overlaps the stretch. A stretch inside a gap between two segments counts as unrecorded.

## Night overview

`waveform.night` returns what the [whole-night strip](#whole-night-strip) shows for one night, read by `WaveformService.night` in `packages/server/src/waveform/waveform-service.ts`:

- `sessions`: each session's start and end, from `derived.sessions`.
- `segments`: the time ranges that the night's BRP files cover, from `derived.segments`. A session can include time that no file recorded, so the viewer can show waveforms only inside these ranges.
- `events`: every event of the night, with its type, its duration in seconds, and whether it fell outside every mask-on period.

Each list is in time order. The service reads all three in one transaction, so they come from the same import.

A night with no row in `derived.nights` returns `NOT_FOUND`. A night that has a row and no sessions returns three empty lists.

## Signals

The viewer plots the four signals in `WaveformData.signals`. Flow and pressure come from BRP files, sampled at 25 Hz. Leak and flow limitation come from PLD files, sampled every 2 s. The server returns each signal in its display unit, so leak and flow are in L/min, and `unit` names that unit. The server splits each signal into one piece per recording file. A gap between files separates two pieces, so the plotted line breaks at the gap.

## Lanes

`WaveformChart` in `packages/web/src/waveform/` draws a window as four lanes, one per signal, stacked over one time axis in the home zone. It renders [`EChart`](charts.md) with three options:

- `lanesOption` returns the empty lanes: for each lane, a grid, a time axis, a y axis, and a line without points.
- `signalsOption` returns the part of the chart's option that depends on a window's signals: each y axis's range and name, and each line's points.
- `timeOption` returns the part that depends on the stretch that the chart shows: the range, ticks, and labels of the four time axes, and the tooltip's formatter.

`EChart` merges the options from `signalsOption` and `timeOption` into the option from `lanesOption`. The four time axes cover the same stretch, and only the last lane shows the time labels.

`lanes.ts` lists the lanes. A lane's label has its name, the signal's unit, and how often the machine records the signal, as in "Flow · L/min · 25 Hz".

| Lane | Y axis | Widens by |
|---|---|---|
| Flow | −60 to 60 | 20 |
| Pressure | 4 to 20 | 4 |
| Leak | 0 to 40 | 20 |
| Flow limitation | 0 to 1 | 0.5 |

A lane's y axis has the same range in every window, so a line's height always means the same value. When a value is outside the range, `laneRange` widens the range on that value's side to the next multiple of the lane's step. The flow lane widens both sides by the same amount, so zero stays in the middle. Each y axis labels only its two ends. The flow lane is twice as tall as the others and has a dotted line at zero.

`lanePoints` turns a signal's pieces into the points of its line:

- A piece of raw samples has one point per sample.
- A piece with a range per bucket has two points per bucket: the lowest value and then the highest. When a bucket is one pixel wide, the line from the lowest value to the highest covers every value in the bucket.
- Each piece after the first starts with a point whose value is null, so the line breaks at the gap between two pieces.

### Tooltip

A vertical line crosses every lane at the time of the point in the hovered lane that is nearest to the pointer. The tooltip shows that time, the events at that time, and each lane's value. `waveformTooltip` in `tooltip.ts` builds it:

| Row | Shows |
|---|---|
| Title | The time in the home zone, with seconds, such as "3:15:30 AM EST". When the window has raw samples for flow, the seconds have two decimals. |
| One per event at that time | A square in the event type's color, the type's name, the event's duration in seconds, and "mask off" for an event outside every mask-on period |
| One per lane | The signal's value with its unit. For a piece with a range per bucket, the row shows the bucket's lowest and highest values, such as "-10 – 14 L/min". For a lane without a value at that time, it shows an en dash. |

The square for an event type without a color token is in the text color.

`eventsAt` finds the events. It returns an event with a duration when the time is between the event's start and end. It returns an event without a duration when the time is no more than 0.4% of the window's length from the event's time. On a plot 1,000 pixels wide, 0.4% is 4 pixels.

`valueAt` reads a lane's value. In a piece of raw samples, the value is the sample nearest to that time.

## Zoom and pan

The reader moves the window with gestures on the lanes, with the preset buttons above them, and with the [whole-night strip](#whole-night-strip) under them. Each of them passes the next window to `useLiveWindow`, which [The moving window](#the-moving-window) describes.

### Gestures

| Gesture | Effect |
|---|---|
| Wheel up | Zooms in around the time under the pointer |
| Wheel down | Zooms out around the time under the pointer |
| Pinch on a trackpad | Zooms around the time under the pointer |
| Pinch on a touch screen | Zooms around the time between the fingers |
| Horizontal scroll, or the wheel with Shift | Pans |
| Horizontal drag with one finger | Pans |

A scroll in both directions pans when its horizontal distance is longer, and zooms otherwise, so a two-finger pan that drifts up or down doesn't zoom. A vertical drag with one finger scrolls the page, and the lanes ignore a mouse drag. While the pointer is over the lanes, the wheel doesn't scroll the page.

A zoom in stops at 10 seconds, which is long enough for two or three breaths. A zoom out stops at the night's extent, and a pan stops at the extent's ends. `useWindowGestures` reads the gestures with `@use-gesture/react` and calls the functions in `moveWindow.ts`, which return the window after each gesture event.

### Presets

Above the lanes, `WindowPresets` has a button for each preset stretch. `presetWindow` returns the stretch that a button shows:

| Button | Shows |
|---|---|
| 1 min, 5 min, 30 min | A stretch of that length around the middle of the current stretch. Near the night's start or end, the stretch shifts to stay inside the night and keeps its length. On a night shorter than that length, the stretch is the whole night. |
| Session | The session that contains the middle of the current stretch. When the middle is between two sessions, the button shows the nearer session, or the earlier session when both are equally near. The button is disabled on a night without sessions. |
| Night | The night's extent |

`selectedPreset` returns the button that shows as selected: Night when the stretch is the whole night, Session when the stretch is one of the sessions, and a length button when the stretch has that button's length.

### Whole-night strip

Under the lanes, `OverviewStrip` draws the whole night, from the start of the night's extent to its end:

- A grey bar marks each session.
- A tick above the bars marks each event, in its type's color. The tick for an event type without a color token is in the text color.
- An outlined box marks the stretch that the viewer shows. The box is at least 6 pixels wide, so a 10-second stretch stays visible.
- The line above the strip shows the number of sessions and the stretch's times. The line below it shows round times in the home zone: up to five on a page narrower than 640 pixels, and up to nine on a wider one.

The box is the thumb of a React Aria slider whose value is the middle of the stretch. Dragging the box, clicking the strip, and pressing an arrow key each move the stretch and keep its length. A click puts the stretch's middle at the clicked time. The slider's step is a thousandth of the night or a tenth of the stretch, whichever is shorter, so the box follows the pointer during a drag, and an arrow key moves a short stretch by a tenth of its length.

### The moving window

```mermaid
sequenceDiagram
  participant G as Gesture, preset, or strip
  participant L as useLiveWindow
  participant C as WaveformChart
  participant Q as useWindowQuery
  participant W as waveform.window
  participant A as Address
  loop each move
    G->>L: the next window
    L->>C: draw the signals it has on the new time axis
    L->>Q: the next window
  end
  loop about every 100 ms while the window moves
    Q->>W: fetch the window, rounded to whole seconds
    W->>C: draw the new signals
  end
  Note over L: 200 ms without a move
  L->>C: the window in whole seconds
  L->>A: replace the stretch
```

`useLiveWindow` stores the window while the reader moves it, so the chart redraws on every move without a request. On a move, the chart merges only the option from `timeOption`, so ECharts moves the time axes and keeps each lane's points. When a window's signals arrive, the chart merges the option from `signalsOption`, so ECharts sets the points and the y axes' ranges without building the lanes again. Until then, the lanes are empty for any time that the loaded signals don't cover.

`useWindowQuery` [loads the window](#loading-a-window) while the reader is still moving it, so new signals arrive during a zoom or a pan.

After 200 ms without a move, `settleWindow` rounds the window's start and length to whole seconds, and the page replaces the stretch in the address with the result. The address changes without a history entry, so Back leaves the viewer.

While the window moves, `useLiveWindow` ignores changes to the address. If the address changes to an earlier settled window after the next move has started, the lanes stay on the moving window.

## Loading a window

`useWindowQuery` calls `waveform.window` to fetch the window that the viewer shows. The lanes fill the page's width, so the page measures its width with `useElementWidth` from `src/lib/useElementWidth.ts` and asks for one bucket per pixel. `useElementWidth` returns a new width after the width has stopped changing for 200 ms, so the page sends one request when the reader resizes the browser. For a night without sessions or recordings, the page skips the request.

A zoom or a pan changes the window on every event, so `useWindowQuery` limits how often it sends requests:

- It sends the next request when the response to the previous request has arrived and 100 ms have passed since it sent that request. Drawing new signals takes about twice as long as moving the time axes, so a response for every frame would slow the gesture.
- That request is for the window that the viewer shows at that time. The hook skips the windows in between.
- Each request is for the window as `settleWindow` rounds it. The page writes the same rounded window to the address when the gesture ends, so that window is already loaded.

`WaveformLanes` shows the request's state in the Signals section:

| The request | The section shows |
|---|---|
| The first window is loading | An empty box as tall as the lanes, with "Loading…" after half a second |
| A window has arrived | The lanes |
| A later window is loading | The last loaded window's signals, on the later window's time axis |
| The window failed | "Couldn’t load the signals", the error's message, and a Retry button |

For a `PRECONDITION_FAILED` error, `windowErrorText` returns "A recording file changed after airway imported it. The next import reads it again." in place of the error's message.

The query cancels a request when the width changes, or when the reader leaves the page.

## Reading a window

`WaveformService.window` reads a window in three steps.

```mermaid
flowchart TD
  q["One transaction: the night's row,<br>the files of the segments that overlap the window,<br>and the events that overlap it"]
  q -->|no nights row| nf[not_found]
  q --> f["Per file: compare the size with the size at import"]
  f -->|differs, or the file is gone| fc[file_changed]
  f --> r["Read the header and the records that cover the window"]
  r --> d["Downsample each signal and convert it to its display unit"]
```

1. One transaction reads the night's row, the BRP and PLD files of the segments that overlap the window (`derived.files` joined to `derived.segments`), and the events that overlap the window. A PLD recording that the machine split into two files gives two pieces.
2. `readEdfRecords` reads each file ([Ingest](ingest.md#scanning)). It reads the header and then only the records that cover the window, so a 1-minute window reads about 6 KB of a BRP file. The window first widens to whole buckets, because a bucket can cross a record.
3. `piecesOf` makes a `SignalView` of each signal from the bytes that `readEdfRecords` returned ([Ingest](ingest.md#data-records)). `downsample` turns each view into a piece. For a window that plots buckets, the view decodes only the lowest and highest value of each bucket. For a window that plots raw samples, the view decodes the records that contain them. `piecesOf` then converts the piece to the display unit. A file's start time comes from its header, on the device's clock. When a file lacks one of the signals that the viewer reads from files of its kind, the window fails with `unreadable`.

A window that overlaps no segment returns the four signals with empty lists of pieces. An event overlaps the window when it starts before the window ends and ends at or after the window's start.

| Error | tRPC code | Meaning |
|---|---|---|
| `not_found` | `NOT_FOUND` | The night is missing from `derived.nights` |
| `file_changed` | `PRECONDITION_FAILED` | A file is gone, or its size differs from its size at import. The server skips the file, and the next import reads it again. |
| `unreadable` | `INTERNAL_SERVER_ERROR` | The server can't read or parse a file's header or records. The service logs the cause. |

The `waveform.window` span records the night, the pool, the bucket count, the number of files read, and the bytes read.

## Recording files

`GET /recordings/<night>` returns a night's recording files whole: each BRP and PLD file that holds a segment's data. The server sends the files as they are in the CPAP data folder, so the caller decodes them with `@airway/edf`, as ingest does.

The body is `multipart/form-data`, which `Response.formData()` parses. Each part holds one file. The part's name is the file's kind, `brp` or `pld`, and its filename is the file's name. The parts are in path order. The `zstd` middleware compresses the body ([Server](server.md#trpc)).

`WaveformService.recordings` reads the night in two steps:

1. One transaction reads the night's row, and reads each file's path, kind, size, and SHA-256 from `derived.files`. `recordingsVersion` hashes the paths and SHA-256 values into the night's version. The version changes when ingest imports a file whose bytes changed, and when ingest adds or removes one of the night's files.
2. The service reads each file whole and compares its size with the size at import.

The version is the response's `ETag`. The tag is weak, because the compressed and the uncompressed body share it. `Cache-Control: private, no-cache` lets the browser store the response and makes the browser revalidate it on every load, because an import can replace a night's files at any time. When the request's `If-None-Match` matches the current version, the service skips the second step and the server responds with `304 Not Modified`.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  B->>S: GET /recordings/2030-01-07
  S->>S: Read the files' version from derived.files
  S->>S: Read each file
  S-->>B: 200 with ETag W/"<version>" and the files
  Note over B: Stores the response
  B->>S: GET /recordings/2030-01-07 with If-None-Match W/"<version>"
  S->>S: Read the files' version from derived.files
  S-->>B: 304 Not Modified
  Note over B: Uses the stored files
```

For a failed request, the server returns `{ "error": "<kind>" }` with the status that tRPC uses for the same error.

| Error | Status | Meaning |
|---|---|---|
| `bad_night` | 400 | The path's night isn't an ISO date |
| `not_found` | 404 | The night is missing from `derived.nights` |
| `file_changed` | 412 | A file is gone, or its size differs from its size at import. The next import reads it again. |
| `timeout` | 408 | The query ran past the pool's statement timeout |
| `unavailable` | 503 | The server couldn't reach the database |
| `unreadable` | 500 | The server can't read a file. The service logs the cause. |

The `waveform.recordings` span records the night, the pool, the number of files, whether the request's `If-None-Match` matched the version, and the bytes read.

In the web app, `loadRecordings` requests the route through the API client's `fetch` ([Web](web.md#api-client)). `readRecording` parses each file's header with `readHeader` and keeps the header beside the bytes of the file's records. A failed response throws an `HttpError` with the response's status. A file whose header can't be parsed, or that ends inside a record, throws an error that names the file.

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
