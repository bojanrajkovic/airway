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

"Copy link" copies the address of the night and stretch. `WaveformLanes` draws the stretch's [lanes](#lanes) once the page has [loaded the night's recordings](#loading-a-night). A line under the lanes lists each part of the stretch that no recording covers (`gapsIn`). For a night without sessions or recordings, the viewer shows "No recordings for this night".

## What the viewer requests

The viewer sends two requests for a night, and it draws every zoom and pan from their responses.

| Request | Returns |
|---|---|
| `waveform.night` with `{night}` | `WaveformOverview`: the [whole-night strip](#night-overview), with sessions, the time ranges that have recordings, and events |
| `GET /recordings/<night>` | The night's [recording files](#recording-files), which the browser decodes and [downsamples](#downsampling) |

`@airway/contract/api/waveform` defines the input and return types of `waveform.night`. For each window, the viewer combines the two responses into a `WaveformData`, which contains the signals and events to plot.

## Links

`waveformLink({night, from, to})` in `@airway/contract/api/waveform` returns the viewer's path for a stretch of one night: `/waveform/<night>/<from>/<to>`, with the night as a date and the two instants in UTC. The server and the web app both build their links with it.

`WaveformService.open` returns that path on the app's public URL for the `open_waveform` tool ([MCP](mcp.md#open_waveform)). It returns `unrecorded` when none of the night's segments overlaps the stretch. A stretch inside a gap between two segments counts as unrecorded.

## Night overview

`waveform.night` returns what the [whole-night strip](#whole-night-strip) shows for one night, read by `WaveformService.night` in `packages/server/src/waveform/waveform-service.ts`:

- `sessions`: each session's start and end, from `derived.sessions`.
- `segments`: the time ranges that the night's BRP files cover, from `derived.segments`. A session can include time that no file recorded, so the viewer can show waveforms only inside these ranges.
- `events`: every event of the night, with its type, its duration as a `Temporal.Duration`, and whether it fell outside every mask-on period.

Each list is in time order. The service reads all three in one transaction, so they come from the same import.

A night with no row in `derived.nights` returns `NOT_FOUND`. A night that has a row and no sessions returns three empty lists.

## Signals

The viewer plots the four signals in `WaveformData.signals`. Flow and pressure come from BRP files, sampled at 25 Hz. Leak and flow limitation come from PLD files, sampled every 2 s. `windowData` returns each signal in its display unit, so leak and flow are in L/min, and `unit` names that unit. It splits each signal into one piece per recording file. A gap between files separates two pieces, so the plotted line breaks at the gap.

## Lanes

`WaveformChart` in `packages/web/src/waveform/` draws a window as an [event band](#event-band) and four lanes, one per signal, stacked over one time axis in the home zone. It renders [`EChart`](charts.md) with three options:

- `lanesOption` returns the empty band and the empty lanes. The band and each lane have a grid, a time axis, and a y axis, and each lane also has a line without points.
- `signalsOption` returns the part of the chart's option that depends on a window's signals and events: each y axis's range and name, each line's points, and the band's events.
- `timeOption` returns the part that depends on the stretch that the chart shows: the range, ticks, and labels of the time axes, and the tooltip's formatter.

`EChart` merges the options from `signalsOption` and `timeOption` into the option from `lanesOption`. Each lane's plot is as tall as one chart row, which [`useChartHeight`](charts.md) returns, and the flow lane's plot is two rows tall. The time axes cover the same stretch, and only the last lane shows the time labels.

`lanes.ts` lists the lanes. A lane's label has its name, the signal's unit, and how often the machine records the signal, as in "Flow · L/min · 25 Hz".

| Lane | Y axis | Widens by |
|---|---|---|
| Flow | −60 to 60 | 20 |
| Pressure | 4 to 20 | 4 |
| Leak | 0 to 40 | 20 |
| Flow limitation | 0 to 1 | 0.5 |

A lane's y axis has the same range in every window, so a line's height always means the same value. When a value is outside the range, `laneRange` widens the range on that value's side to the next multiple of the lane's step. The flow lane widens both sides by the same amount, so zero stays in the middle. Each y axis labels only its two ends. The flow lane is twice as tall as the others. Its dotted line at zero is the only grid line that the lanes draw.

`lanePoints` turns a signal's pieces into the points of its line:

- A piece of raw samples has one point per sample.
- A piece with a range per bucket has two points per bucket: the lowest value and then the highest. When a bucket is one pixel wide, the line from the lowest value to the highest covers every value in the bucket.
- Each piece after the first starts with a point whose value is null, so the line breaks at the gap between two pieces.

### Event band

The band is one row above the lanes, 14 pixels tall. It draws a rectangle for each event in the window, from the event's start to its end, and every event type shares the row.

- A rectangle is in its event type's color, or in the text color for a type without a color token.
- `bandSpan` returns a rectangle's left edge and width. A rectangle is at least 2 pixels wide, so an event without a duration shows as a tick. Every event shows as a tick when the window covers the whole night. When part of an event is outside the window, the rectangle covers the part inside.
- `bandLabel` returns the label inside a rectangle. The label is the type's name when the name fits, or the type's abbreviation (OA, CA, UA, or H) when only the abbreviation fits. Arousal and Other aren't abbreviated, so their rectangles are labeled only when the name fits. A rectangle that is too narrow for its type's name and abbreviation is unlabeled.

The band is a custom series in the same chart as the lanes, so the tooltip's line crosses the band, and the reader can zoom and pan over the band as well as over the lanes.

### Tooltip

A vertical line crosses the band and every lane. Over a lane, the line is at the time of the point in that lane that is nearest to the pointer. Over the band, it's at the pointer. The tooltip shows the line's time, the events at that time, and each lane's value. `waveformTooltip` in `tooltip.ts` builds it:

| Row | Shows |
|---|---|
| Title | The time in the home zone, with seconds, such as "3:15:30 AM EST". When the window has raw samples for flow, the seconds have two decimals. |
| One per event at that time | A square in the event type's color, the type's name, the event's duration in seconds, and "mask off" for an event outside every mask-on period |
| One per lane | The signal's value with its unit. For a piece with a range per bucket, the row shows the bucket's lowest and highest values, such as "-10 – 14 L/min". For a lane without a value at that time, it shows an en dash. |

The square for an event type without a color token is in the text color.

`eventsAt` finds the events. It returns an event with a duration when the time is between the event's start and end. It returns an event without a duration when the time is no more than 0.4% of the window's length from the event's time. On a plot 1,000 pixels wide, 0.4% is 4 pixels.

`valueAt` reads a lane's value. In a piece of raw samples, the value is the sample nearest to that time.

## Zoom and pan

The reader moves the window with gestures on the lanes, with the preset buttons and the event buttons above them, and with the [whole-night strip](#whole-night-strip) under them. Each of them passes the next window to `useLiveWindow`, which [The moving window](#the-moving-window) describes.

### Gestures

| Gesture | Effect |
|---|---|
| Wheel up | Zooms in around the time under the pointer |
| Wheel down | Zooms out around the time under the pointer |
| Pinch on a trackpad | Zooms around the time under the pointer |
| Pinch on a touch screen | Zooms around the time between the fingers |
| Horizontal scroll, or the wheel with Shift | Pans |
| Horizontal drag with one finger | Pans |

A scroll in both directions pans when its horizontal distance is longer, and zooms otherwise, so a two-finger pan that drifts up or down doesn't zoom. A vertical drag with one finger scrolls the page, and a mouse drag [selects a time range](#selecting-a-time-range). While the pointer is over the lanes, the wheel doesn't scroll the page.

A zoom in stops at 10 seconds, which is long enough for two or three breaths. A zoom out stops at the night's extent, and a pan stops at the extent's ends. `useWindowGestures` reads the gestures with `@use-gesture/react` and calls the functions in `moveWindow.ts`, which return the window after each gesture event.

### Presets

Above the lanes, `WindowPresets` has a button for each preset stretch. `presetWindow` returns the stretch that a button shows:

| Button | Shows |
|---|---|
| 1 min, 5 min, 30 min | A stretch of that length around the middle of the current stretch. Near the night's start or end, the stretch shifts to stay inside the night and keeps its length. On a night shorter than that length, the stretch is the whole night. |
| Session | The session that contains the middle of the current stretch. When the middle is between two sessions, the button shows the nearer session, or the earlier session when both are equally near. The button is disabled on a night without sessions. |
| Night | The night's extent |

`selectedPreset` returns the button that shows as selected: Night when the stretch is the whole night, Session when the stretch is one of the sessions, and a length button when the stretch has that button's length.

### Event buttons

Beside the presets, `EventNav` has the "Previous event" and "Next event" buttons. On a page narrower than 640 pixels, the two buttons share a row under the presets. `adjacentEventWindow` in `adjacentEvent.ts` returns the stretch that a button shows:

- "Previous event" moves the stretch to the event with the nearest middle before the stretch's middle. "Next event" moves it to the event with the nearest middle after the stretch's middle. The buttons step through overlapping events in the order of their middles.
- The stretch keeps its length, and its middle moves to the event's middle. Near the night's start or end, the stretch stays inside the night, and the event is off-center.
- `settleWindow` rounds the stretch to whole seconds, so the page writes the same stretch to the [address](#the-moving-window).

A button skips an event when moving to it would leave the stretch unchanged, because the viewer already shows that event. A button is disabled when it would skip every event on its side of the stretch's middle, or when that side has no events. Skipping these events has three effects:

- Neither button stops on the event that the stretch is centered on.
- "Previous event" is disabled once the stretch reaches the night's start, and "Next event" once it reaches the night's end.
- Both buttons are disabled when the stretch is the whole night.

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
  participant G as Gesture, button, or strip
  participant L as useLiveWindow
  participant D as windowData
  participant C as WaveformChart
  participant A as Address
  loop each move
    G->>L: the next window
    L->>D: the next window
    D->>C: the window's signals, from the loaded night
  end
  Note over L: 200 ms without a move
  L->>C: the window in whole seconds
  L->>A: replace the stretch
```

`useLiveWindow` stores the window while the reader moves it. On every move, the page calls [`windowData`](#loading-a-night) for the new window, and the chart draws the result. The chart merges the options from `timeOption` and `signalsOption`, so ECharts moves the time axes and sets each lane's points and y-axis range without building the lanes again.

After 200 ms without a move, `settleWindow` rounds the window's start and length to whole seconds, and the page replaces the stretch in the address with the result. The address changes without a history entry, so Back leaves the viewer.

While the window moves, `useLiveWindow` ignores changes to the address. If the address changes to an earlier settled window after the next move has started, the lanes stay on the moving window.

## Events in view

Under the whole-night strip, `EventsInView` shows a table of the events that overlap the stretch in the address, in time order. The table lists the same events as the [event band](#event-band), as text. The table reads the stretch from the address, so its rows change only after a zoom or a pan settles.

| Column | Shows |
|---|---|
| Time | The event's start in the home zone, with seconds. For an event without a duration, the machine records the end, so the column shows the end. |
| Event | A square in the event type's color, the type's name, and "mask off" for an event outside every mask-on period |
| Length | The event's duration in seconds, or an en dash for an event without a duration |

`eventsIn` finds the events, and `windowData` calls it for the event band's events too. An event overlaps the stretch when it starts before the stretch ends and ends at or after the stretch's start.

When no event overlaps the stretch, `EventsInView` shows "No events in view." in place of the table.

## Selecting a time range

A drag across the lanes with the mouse's main button selects the time range between the drag's start and the pointer. A drag that leaves the lanes selects up to their edge. `dragSelection` in `selection.ts` rounds the time range's two instants to the nearest whole second and puts the earlier instant first. A press is a click when the mouse moves less than 3 pixels.

```mermaid
stateDiagram-v2
  [*] --> None
  None --> Selected: mouse drag across the lanes
  Selected --> Selected: another mouse drag
  Selected --> None: Escape, or a click on the lanes
```

- The chart draws a box behind the traces in the selected range, in the color of a selected table row. `selectionBox` places the box and cuts it off at the edges of the stretch that the lanes show.
- The selection is a time range, so the box moves with the signals during a zoom or a pan.
- The row of controls shows the selection's times and length between the presets and the event buttons, as in "Selected 3:13:30 AM – 3:14:10 AM EST · 40 s · Esc clears the selection". On a device whose main pointer is a mouse, the text reads "Drag across the signals to select a time range" while there's no selection.
- The viewer stores the selection in its own state. The address contains only the night and the stretch, so a link or a reload opens the viewer without a selection. A change of night also clears the selection.

Only a mouse drag selects, because a drag with one finger [pans](#gestures).

## Adding a note

`AddNoteLink` renders a link to `/notes/new`. The link's search params are the night and the two instants of a time range, and the [new note form](notes.md#prefill) starts with the night and the time range filled in. The link's text and time range depend on the selection:

| The viewer has | The link reads | The time range is |
|---|---|---|
| No selection | Add note | The stretch in the viewer's address |
| A [selection](#selecting-a-time-range) | Add note for selection | The selection |

On a page at least 1024 pixels wide, the link is beside "Copy link". On a narrower page, the link is between the whole-night strip and the [events in view](#events-in-view), so it's the same distance from the signals for any number of events. On a narrower page, a caption, such as "Opens a note for 3:13:30 AM – 3:14:10 AM EST", shows the times that the note starts with. Below 640 pixels, the link is as wide as the page and the caption is under it. From 640 pixels, the caption is beside the link. For a night without sessions or recordings, the viewer omits the link.

## Loading a night

The browser loads a night's recording files once and builds every window from them.

```mermaid
flowchart TD
  l["Route loader: start GET /recordings/&lt;night&gt;<br>and fetch waveform.night"]
  l --> f["loadRecordings: read each file of the response"]
  f --> h["readRecording: parse the header,<br>return it with the bytes of the records"]
  h -->|"the header can't be parsed,<br>or the file ends inside a record"| e[The load fails]
  h --> r["signalRuns: make a run for each signal that the viewer plots"]
  r -->|the file lacks a signal| e
  r --> w["windowData, for every window:<br>downsample each run and convert it to its display unit"]
```

1. The route's loader starts the request for the [recording files](#recording-files) and then awaits `waveform.night`, so both requests run at the same time. The page calls `useQuery` with the same query options, so it shares the loader's request. For a night without sessions or recordings, the server returns an empty `multipart/form-data` body.
2. `loadRecordings` requests `/recordings/<night>` through the API client's `fetch` ([Web](web.md#api-client)). For a failed response, it throws an `HttpError` with the response's status.
3. `readRecording` parses each file's header with `readHeader` and returns the header with the bytes of the file's records. `signalRuns` returns one run for each signal that the viewer reads from that kind of file. A run is a `SignalView` of the signal's samples ([Ingest](ingest.md#data-records)) with the file's start time and the time between samples. A view decodes samples only when a window reads them. A file's start time comes from its header, on the device's clock. For a file that it can't read, or that lacks one of those signals, `loadRecordings` throws an error whose message includes the file's name.
4. `windowData` builds the signals of one window. It [downsamples](#downsampling) each run into one piece, at one bucket per pixel of the page's width, and converts the piece to the signal's display unit. A run holds one file's samples, so a PLD recording that spans two files becomes two pieces. For a window outside every recording, it returns the four signals with empty lists of pieces. It also returns the events from `waveform.night` that overlap the window. An event overlaps the window when it starts before the window ends and ends at or after the window's start.

The lanes fill the page's width, so the page measures its width with `useElementWidth` from `src/lib/useElementWidth.ts`. `useElementWidth` returns a new width after the width has stopped changing for 200 ms.

`WaveformLanes` shows the load's state in the Signals section:

| The load | The section shows |
|---|---|
| The recording files are loading | An empty box as tall as the lanes, with "Loading…" after half a second |
| The recording files have arrived | The lanes |
| The load failed | "Couldn’t load the signals", the error's message, and a Retry button |
| A load failed after the recording files arrived | The lanes, from the files that arrived |

For a 412 response, `signalsErrorText` returns "A recording file changed after airway imported it. The next import reads it again." in place of the error's message.

The loader requests the night's files each time the viewer opens. The browser sends the stored response's `ETag`, and for an unchanged night the server responds with `304` before it reads any file. When a zoom or a pan changes the address, the loader runs again and reuses the loaded files.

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

When a request fails with one of these kinds, the server returns `{ "error": "<kind>" }` with the status that tRPC uses for the same kind:

| Kind | Status | Meaning |
|---|---|---|
| `bad_night` | 400 | The path's night isn't an ISO date |
| `not_found` | 404 | The night is missing from `derived.nights` |
| `file_changed` | 412 | A file is gone, or its size differs from its size at import. The next import reads it again. |
| `timeout` | 408 | The query ran past the pool's statement timeout |
| `cancelled` | 499 | The browser closed the connection before the server finished |

When the service throws, the HTTP app's [error handler](server.md#routes) logs the error and responds in plain text. The status is 503 when the database is unavailable, and 500 for any other error, such as a failed file read.

The `WaveformService.recordings` span records the night, the pool, the number of files, whether the request's `If-None-Match` matched the version, and the bytes read. When a file is gone, or its size differs from its size at import, `recordings` logs the path of the first such file at `warn`. In that case, the span's status is error and its `error.type` is `file_changed`.

## Downsampling

`downsample` in `packages/web/src/waveform/` turns one file's samples for one signal into one piece. A piece's values are evenly spaced from its start time.

The window's length, the signal's sample rate, and the number of buckets set how many samples a bucket holds. The page calls `windowData` with one bucket per pixel of its width. When a bucket would hold more than two samples, each point is the bucket's lowest and highest value (`kind: "range"`). When it would hold two or fewer, the points are the raw samples (`kind: "samples"`), so zooming in far enough shows single breaths. Each signal switches at its own zoom level. A 5-minute window at 1,000 buckets returns ranges for flow and raw samples for leak.

```
samples in the file:  0 1 2 3 4 5 6 7 8 9 10 11 ...     4 samples per bucket
bucket edges:         |       |       |         |
window:                     [from ......... to]
returned buckets:     |   0   |   1   |    2    |
```

Buckets are counted from the file's first sample, and the piece includes the whole of each bucket that the window touches. Two windows at the same zoom level therefore return the same values for the buckets they share, and the plotted band holds still while the reader pans. A range piece can have up to two buckets more than the window asks for.

For a range piece, the run's `SignalView` decodes only the lowest and highest value of each bucket.

A sample that the file marks as out of range is NaN. A bucket's lowest and highest value ignore NaN samples. Both are NaN when every sample in the bucket is NaN.
