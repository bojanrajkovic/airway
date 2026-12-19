# Web

`packages/web` is a React 19 app built with Vite. `pnpm dev` serves it with hot reload and forwards requests for the server's paths, such as `/trpc`, to the server. `pnpm build` writes it to `packages/server/dist/public/`, where the server serves it.

## Startup

`src/main.ts` loads `temporal-polyfill` only in browsers without a native `Temporal`, then imports `src/start.tsx`, which renders the app. The polyfill loads before the app, so a module that uses `Temporal` at import time works in every browser.

The page follows the device's light or dark setting, because `index.html` and `src/styles/base.css` both declare `color-scheme: light dark`. The app imports `base.css`, which imports `tokens.css` and sets the page color, text color, font, and focus ring.

## Routes

`src/router.tsx` defines the routes in code with [TanStack Router](https://tanstack.com/router). `createAppRouter` builds the router, and `src/App.tsx` renders it with the browser's history. Tests pass `createAppRouter` a memory history that starts at the test's path.

```mermaid
flowchart LR
  root["root: AppShell"] --> index["/ (redirects to /trends)"]
  root --> trends["/trends (redirects to a range)"]
  root --> range["/trends/$step/$from/$to"]
  root --> explore["/explore (lazy)"]
  root --> sql["/explore/sql (lazy)"]
  root --> share["/s/$code (lazy)"]
  root --> waveform["/waveform/$night/$from/$to"]
  root --> notes["/notes (lazy)"]
  notes --> newNote["/notes/new (lazy)"]
  notes --> note["/notes/$id (lazy)"]
  notes --> edit["/notes/$id/edit (lazy)"]
```

The root route renders `AppShell`, and each page renders inside it. `/` redirects to `/trends`, the home page. `/trends` redirects to the default range on `/trends/$step/$from/$to`, as [Trends](trends.md#the-trends-route) describes. The range route fetches the trends page's data before it renders the page ([Loading](trends.md#loading)). `/explore` reads its query from `?q=`, as [Explorer](explorer.md#url-state) describes. `/s/$code` opens a [short link](explorer.md#opening-a-short-link). `/notes` fetches the list of notes and renders it beside its child page, `/notes/new` or `/notes/$id` ([Notes](notes.md#web-pages)). `/notes/$id` fetches one note. For a finding, it also fetches the finding's short code and snapshots ([Finding page](notes.md#finding-page)). `/notes/$id/edit` fetches the note for the edit form. `/notes/new` shows the form that adds a note, and a link can [fill in](notes.md#prefill) the form's night and time range. `/waveform/$night/$from/$to` opens the waveform viewer at a stretch of one night ([Waveforms](waveforms.md#the-viewers-route)).

The explorer's three routes (`/explore`, `/explore/sql`, and `/s/$code`) load their components from `src/routes/explore.lazy.tsx` with `.lazy()`. The build puts that module in its own chunk, so the other pages don't download the query builder. A lazy route file exports only the component, so `src/router.tsx` defines `/explore`'s `validateSearch` and `beforeLoad` and `/s/$code`'s loader. The four notes routes load their components from `src/routes/notes.lazy.tsx` the same way, so the other pages don't download the Markdown renderer.

The router reads and writes search params with `parseSearch` and `stringifySearch` from `src/explore/search.ts`. They keep `q` as text and handle every other param as TanStack Router's defaults do. The router's `search.strict` option is on, so a link that keeps the current search params keeps only the ones that the next page's routes validate.

### Loading app.status

`src/App.tsx` creates the [API client](#api-client) with `createBrowserApi()`, passes it to `createAppRouter` as the router's context, and wraps the router in TanStack Query's `QueryClientProvider`. Tests pass `createAppRouter` a client from `createApi` that already holds a status, so they send no request.

The root route's `beforeLoad` fetches `app.status` through the client and returns it as `status`, so every route reads `status` from its context. `AppStatus` is the type that `app.status` returns in the contract. `AppShell` shows `displayName` and `deviceModel` in the header and provides `timeZone` to the page. `nights` holds the first and last imported nights, and `/trends` reads the last one. Before the first import, `deviceModel` and `nights` are null, and the header shows only the display name.

`beforeLoad` runs on every navigation. The query's result stays fresh for one minute, so a navigation after that fetches `app.status` again. A tab that stays open picks up the nights that a later import adds. When that later request fails, the route keeps the status it has, so the page still loads.

The header renders in every state of the `app.status` request:

| State | The header shows | Below the header |
|---|---|---|
| Loading | The app name and the links | `Pending` |
| The request fails | The app name and the links | The error panel from `RouteError`: "No access" for a 403, or the failure with Retry |
| Loaded | The app name, the display name and device model, and the links | The page |

The root route sets `pendingMs` and `pendingMinMs` to 0. The router's defaults would leave the first load blank for a second and then hold the loading state for at least half a second. `Pending` waits half a second before it shows its text, so a fast load shows the header and then the page.

## API client

`src/api/trpc.ts` creates the client for the server's tRPC API. `createApi(fetch)` returns an object with these fields:

- `queryClient`, a TanStack Query `QueryClient`.
- `trpc`, which has an entry for each of the server's procedures. `trpc.app.status.queryOptions()` returns the options for `useQuery` or `queryClient.query`.
- `client`, the plain tRPC client, which calls a procedure and returns a promise. The explorer uses it to run the `query.run` mutation through `useQuery` (see [Explorer](explorer.md#running-the-query)).
- `fetch`, the `fetch` that the client sends its requests through. Code that requests a route outside tRPC, such as `/recordings`, calls it, so `signInFetch` handles a 401 from that route too.

The procedures' input and output types come from `AppRouter`. The web app imports it from `@airway/server/trpc` as a type only, so the server's code stays out of the web build.

The client sends each request to `/trpc` and batches the calls that start together into one request. A `splitLink` sends each `query.run` and `sql.run` call in a request of its own, so a slow query doesn't delay the other calls. The client encodes values with the contract's superjson transformer, so a `Temporal.PlainDate` from the server arrives as a `Temporal.PlainDate`.

The client sends `Accept: application/json` with every request. An identity-aware proxy such as Pomerium responds to a request that accepts HTML with a redirect to its sign-in page, and `fetch` can't use that redirect. With this header, the proxy responds with 401 once the sign-in session has ended.

`createBrowserApi()` wraps the browser's `fetch` in `signInFetch` from `src/api/fetch.ts`:

- On a 401, `signInFetch` sets a flag in `sessionStorage` and reloads the page. The proxy redirects the page load to its sign-in page. The request never settles while the page unloads, so the page keeps its current view. Other requests that get a 401 while the page unloads stay pending too.
- If the reloaded page receives another 401, `signInFetch` returns that response to the caller, and the page shows a failure.
- `signInFetch` clears the flag on any other response, so a later 401 reloads the page again.

A query that fails runs again up to three times, except after a 4xx response. `shouldRetry` in `src/api/trpc.ts` makes that decision.

`httpStatus(error)` in `src/api/errors.ts` returns the HTTP status of the response that caused a client error. It reads the status from the procedure's error when the server sent one, and from the response otherwise. The auth check's 403 response has a body in another format, so `httpStatus` reads the status from the response. Code that requests a route outside tRPC throws an `HttpError` for a failed response. `httpStatus` returns that error's status, so `shouldRetry` stops after a 4xx response from either kind of request.

### Mutations

`src/notes/mutations.ts` wraps `notes.add`, `notes.update`, `notes.delete`, and `notes.restore` in TanStack Query's `useMutation`. After an edit, delete, or restore, the mutation writes the returned note into the `notes.get` cache. After any of the four mutations, `invalidateNoteLists` marks every cached `notes.list` result stale. It matches on the procedure's key prefix, so it covers the notes list for each filter and the notes that the trends page reads for its markers. Queries that the current page uses fetch again in the background while the page opens the new note. Other queries fetch again the next time a page reads them.

## Layout

`src/layout/AppShell.tsx` renders the page header and a `<main id="content">` that contains the page. The header is one row at every width: the app name, then the display name and device model, then links to Trends, Explore, and Notes. `AppShell` takes the status as one `status` prop. With a null `status`, the header leaves out the display name and device model. The link to the current page has `aria-current="page"` and is bold and underlined. A link counts as current on its own path and every path under it, so Notes is current on `/notes/new`.

Each link is `--control-height` tall: 44 px on a touch screen and 32 px with a mouse. The first Tab on a page shows a "Skip to content" link, which moves focus to `<main>`.

Every page has three layouts:

| Width | Devices | Page gutter |
|---|---|---|
| Below 640 px | Phones | 16 px |
| 640 to 1023 px | Tablets in portrait | 24 px |
| 1024 px and up | Laptops, and tablets in landscape | 24 px |

`AppShell` puts 16 px between the header's rule and the page, and `base.css` sets the margin of `<h1>` to 0, so the shell's 16 px is the only space above a page's first element. A page's heading row has 16 px of padding below it, so the heading has 16 px above and below.

Media queries can't read custom properties, so every stylesheet uses literal breakpoints: `@media (width >= 640px)` and `@media (width >= 1024px)`. `AppShell.module.css` stores the gutter in `--gutter`, so any rule inside the shell can read it.

A page title is an `<h1>`, and `base.css` sets its size to `--font-size-title`.

## Page states

Three components in `src/ui/` render in place of a page's content while it loads, when it's empty, or when it fails:

- `Pending` renders a busy region with `aria-busy="true"`. It waits half a second before it shows "Loading…", so a load that finishes sooner never shows the text. The region is `aria-live`, so screen readers announce the text when it appears.
- `EmptyState` renders a heading, such as "No nights yet", and a short explanation in an empty section. With `chart`, it centers the text under a drawing of a dashed line, for a section whose chart has no data yet, as in the explorer's "No results yet".
- `ErrorPanel` renders a page error in place of the page. Its title is the page's `<h1>`.

`src/ui/pageError.tsx` defines `PageError`, a union with one member for each kind of error:

| Kind | Shown when | The panel shows |
|---|---|---|
| `no-access` | The server responds with 403 for the account | "No access", and how to get access |
| `not-found` | No route matches the path | "Page not found", the path, and a link to Trends |
| `failure` | Anything else | "Couldn't load this page", the error's raw text in a `<pre>` block, and a Retry button |

The panel text comes from one object with an entry for each kind, so TypeScript rejects a new kind until it has an entry. The raw text of a failure is the error's `Name: message`, followed by one `cause:` line for each error in its `cause` chain. React escapes the text, so HTML tags in an error message appear as written.

The router renders `RouteError` (`src/layout/RouteError.tsx`) when a route throws, and `RouteNotFound` when no route matches. `RouteError` passes the thrown value to `toPageError`, which returns `no-access` when [`httpStatus`](#api-client) returns 403 for it and `failure` for anything else. Retry calls `router.invalidate()`, which loads the route's data again and clears the error.

Each panel renders below the header, so the header still marks the current page's link.

## Times and units

The server reads the home time zone from `AIRWAY_TIME_ZONE` and returns it as `timeZone` in `app.status`. The web app shows every time in that zone, whatever the device's zone is. `AppShell` wraps the page in `HomeZoneProvider` from `src/lib/homeZone.tsx`, and every component gets the zone from `useHomeZone()`. The functions in `src/lib/format.ts` take the zone as a parameter.

`src/lib/format.ts` turns values into text for the browser's locale, which it reads from `navigator.language`. React Aria's date and time fields read the same value, so text and fields use the same formats. A US English browser shows the 12-hour clock, such as `7:42 AM`, and a British English browser shows the 24-hour clock, such as `07:42`. A browser doesn't report the operating system's 24-hour setting, so a reader who wants the 24-hour clock sets the browser's language to one that uses it. Labels and messages are in English in every locale. The examples show US English:

| Function | Returns | Example |
|---|---|---|
| `formatTime(instant, zone)` | The wall time in `zone` | `7:42 AM` |
| `formatWallTime(time)` | The clock time `time`, a `Temporal.PlainTime`, with seconds when they aren't 0 | `2:00 AM` |
| `formatInstant(instant, zone)` | The wall time in `zone` and the zone's abbreviation | `7:42 AM EST` |
| `formatTimeRange(start, end, zone)` | Both wall times in `zone`, with seconds, and the zone's abbreviation | `3:13:30 AM – 3:14:10 AM EST` |
| `zoneAbbreviation(instant, zone)` | The zone's abbreviation at `instant` | `EST` |
| `nightLabel(night)` | Both dates of the night that starts on `night`, a `Temporal.PlainDate` | `Tue, Nov 24 → Wed, Nov 25` |
| `dayLabel(date)` | The weekday, month, and day of `date` | `Tue, Nov 24` |
| `formatDayTime(instant, zone)` | The day and clock time in `zone`, with seconds and the zone's abbreviation | `Mon, Sep 14, 10:00:00 PM EDT` |
| `shortNightLabel(night)` | The first date of the night, for chart axes | `Nov 24` |
| `formatDateRange(from, to, fields)` | Both dates, with each part that they share written once. `fields` sets which parts appear, and defaults to month, day, and year | `Dec 1 – 7, 2026` |
| `formatDuration(seconds)` | Hours and minutes, rounded to the nearest minute | `7h 42m` |
| `formatNumber(value, decimals)` | The value rounded to `decimals` places | `1,204.5` |
| `formatMeasure(value, unit)` | The value rounded to the unit's decimals, then the unit, or an en dash (`–`) for null | `4.2 min` |

The time functions format with Intl's `timeStyle` option, which selects the locale's standard time format. Intl can't combine `timeStyle` with separate date fields, so a function that returns a day and a time, such as `formatDayTime`, formats each in its own call and joins the two with a comma.

`formatInstant` uses `Intl.DateTimeFormat` with the zone, so a fall-back night shows its repeated hour twice with different abbreviations: `1:30 AM EDT`, then `1:30 AM EST`. A spring-forward night skips the missing hour. `zoneAbbreviation` looks the abbreviation up in US English and then British English, whatever the browser's locale is. US English has abbreviations only for American zones. British English also has abbreviations for European zones, such as `BST` and `CET`. A zone with neither shows its offset, such as `GMT+9`.

`formatMeasure` takes a `ColumnUnit` from the contract's registry. Each `ResultColumn` in a query result stores its `ColumnUnit` in `unit`, and the column's values are already in that unit.

## Home screen

`public/manifest.webmanifest` lets a phone add airway to its home screen. Vite copies the files in `public/` to the root of the build, and the server serves them from there. The installed app opens `/trends` in its own window. The manifest sets `background_color` and `theme_color` to the light page color.

| File | Used by |
|---|---|
| `icon.svg` | The browser tab, and the manifest for any size |
| `icon-192.png`, `icon-512.png` | The manifest. `icon-512.png` is also the maskable icon |
| `apple-touch-icon.png` (180 px) | iOS, which reads the `apple-touch-icon` link instead of the manifest |

The icon is a placeholder: a bold lowercase "a" in the text color on the page color. A maskable icon fills its whole square, and the home screen crops it to a shape such as a circle. Every mask shape leaves a centered circle 80% as wide as the icon visible, and the "a" fits inside that circle. So one 512 px file is both the plain and the maskable icon. The PNGs are renders of `icon.svg`. After you change the SVG, render each PNG again at its size and commit it.

`index.html` links the manifest, `icon.svg`, and `apple-touch-icon.png`. It sets `theme-color` once for each color scheme, so the browser's toolbar uses the page color. The installed app loads every page from the server, so it needs a network connection.

## Design tokens

`src/styles/tokens.css` defines every color, font size, spacing step, radius, and duration that the app uses, as CSS custom properties on `:root`. Every other stylesheet reads them with `var()`. Dark values override the light ones under `@media (prefers-color-scheme: dark)`.

| Group | Tokens | Used for |
|---|---|---|
| Surfaces | `--color-page`, `--color-row-selected`, `--color-scrim` | `--color-page`: the page and every overlay. `--color-row-selected`: a hovered or selected row. `--color-scrim`: the dimmed layer behind a dialog or sheet |
| Text | `--color-text`, `--color-text-muted`, `--color-text-destructive` | `--color-text`: body text and links. `--color-text-muted`: labels and captions. `--color-text-destructive`: destructive actions |
| Rules | `--color-rule`, `--color-rule-dotted`, `--color-grid` | `--color-rule`: the solid rule between sections and under headers. `--color-rule-dotted`: the dotted rule between rows. `--color-grid`: chart grid lines |
| Focus | `--color-focus-ring`, `--focus-ring-width` | The color and width of the `:focus-visible` outline |
| Events | `--color-event-obstructive`, `-central`, `-hypopnea`, `-unclassified` | The four event types, wherever they appear |
| Markers | `--color-marker-line`, `--color-marker-glyph` | `--color-marker-line`: the dotted line that marks an event on a chart. `--color-marker-glyph`: the glyph at the top of that line |
| Series | `--color-series-1` to `-10` | Explorer series, in order. The second series is drawn with a dashed line |
| Heatmap | `--heatmap-all-0` to `-4`, and the same for `obstructive`, `central`, `hypopnea`, `unclassified` | Heatmap cells for 0, 1, 2, 3, and 4 or more events per hour |
| Type | `--font-sans`, `--font-mono`, `--font-size-axis` (10 px, text inside a chart), `-caption` (11), `-body` (13), `-title` (20), `-headline` (34) | The system font stack, and `ui-monospace` for SQL and raw specs |
| Line height | `--line-height-body` (1.4), `-tight` (1.1) | `base.css` sets body on `<body>` and tight on `<h1>`; headline numbers use tight |
| Letter spacing | `--letter-spacing-headline` (-0.02em) | Reduces the space between a headline number's characters |
| Spacing | `--space-4`, `-8`, `-12`, `-16`, `-24` | Margins, padding, and gaps, in pixels |
| Shape | `--radius` (3 px), `--radius-round`, `--rule-width` (1 px), `--underline-width` (2 px), `--chart-line-width` (1.4 px), `--control-height` | `--radius`: corners. `--radius-round`: round controls such as radio buttons. `--rule-width`: rules and borders. `--underline-width`: the selected toggle's underline. `--chart-line-width`: chart lines. `--control-height`: buttons and inputs |
| Motion | `--duration` | Transitions |

Fonts come from the device, because the CSP blocks fonts from other hosts. `--control-height` is 32 px, and 44 px when `@media (pointer: coarse)` matches, so controls are easier to tap on a touch screen. `--duration` is `0s` under `@media (prefers-reduced-motion: reduce)`.

Sections use the page background, without cards, shadows, or fills behind them. A solid rule separates sections and a dotted rule separates rows. Color appears only on the event types, the heatmap, the second series, the focus ring, and destructive actions.

### Literal values

`pnpm lint` runs stylelint over `packages/*/src/**/*.css`, CSS Modules included, with the rules in `stylelint.config.js`. Outside `tokens.css`, these properties must use `var()`: colors (any property ending in `color`, plus `background`), `font-size`, `margin`, `padding`, `gap`, `border-radius`, `transition`, and `transition-duration`. Stylelint also checks the longhand values inside a shorthand, so it reports `border: 1px solid #111` and `font: 12px system-ui`. The only literals allowed are `0`, `inherit`, `currentColor`, `transparent`, and `none`. A size can use `calc()` over tokens, such as `calc(-1 * var(--space-8))`. A margin, padding, or gap can't add two tokens, because the sum is a step that the spacing scale doesn't have. The copied React Aria stylesheets in `src/ui/aria/` may add lengths, because those sums place a control inside a field. A color value can't use a function such as `rgb()` or `color-mix()`, because the function would produce a color that the contrast test doesn't check.

Stylelint allows two other kinds of value. A `transition` can include property names and easing keywords, as in `transition: opacity var(--duration) ease-out`. A color property can use a system color such as `Highlight` or `ButtonText`, which the device supplies in forced-colors mode. Use system colors only inside `@media (forced-colors: active)`.

Outside `tokens.css`, a custom property can't be set to a literal color either, so stylelint reports `--button-color: #1d5fa8` and accepts `--button-color: var(--color-text)`.

To add a value, add a token to `tokens.css`, with a dark value if it's a color, and read it with `var()`.

### Contrast check

The contrast test, `tests/styles/tokens.test.ts`, reads `tokens.css` and checks each pair of colors that the page uses against WCAG AA, in the light and dark schemes:

- Each text token meets 4.5:1 on the page color and on the selected-row color.
- The rules, the focus ring, the marker glyph, and the four event colors meet 3:1 on the page color and on the selected-row color.
- Each series color meets 3:1 on the page color.

Every color is a token, so the contrast test replaces contrast checks on rendered pages. When you add a color token for text, an icon, a border, or a focus ring, add it to the contrast test. The contrast test skips `--color-grid` and `--color-marker-line`, which are faint on purpose: grid lines give a chart its structure, and each marker line ends at a marker glyph, which the contrast test checks. It also skips the heatmap ramps, whose lowest steps are close to the page color on purpose.

## Components

Our own components live in `src/ui/`, each as `Name.tsx` with a CSS Module, `Name.module.css`, beside it. Components copied from the React Aria registry live in `src/ui/aria/` and keep their plain CSS files.

`src/ui/aria/Toast.tsx` defines the app's one toast queue, `toastQueue`, and `AppToastRegion`, which `AppShell` renders once after `<main>`. Call `toastQueue.add({ title, action }, { timeout })` to show a toast at the bottom of the screen. `action` is a button, such as Undo, or null. Each toast also has a close button. `Toast.tsx` builds both on React Aria's `UNSTABLE_ToastRegion`, `UNSTABLE_Toast`, and `UNSTABLE_ToastQueue`.

For text that only screen readers should read, such as a chart's description, use `VisuallyHidden` from `react-aria-components/VisuallyHidden`. It keeps the text in the accessibility tree and hides it on screen.

`useCopyLink` in `src/ui/useCopyLink.ts` copies text to the clipboard for a copy button. It returns a `copy` function and a short message for the caller to show beside its button: "Link copied" after a copy, or "Couldn’t copy the link" when the clipboard write fails. A caller can pass other messages, such as "Query text copied". The message clears 4 s after the latest copy.

`src/ui/Tab.module.css` styles every row of tabs: the header's links, the trends page's step links, the explorer's Builder and SQL links, and every `ToggleButtonGroup`. A tab has muted text and 8 px of side padding, and the current or selected tab is bold and underlined. To make a link a tab, add `composes: tab from "../ui/Tab.module.css"` to its class and compose `tabs` on its row. The negative margin of `tabs` lines the first and last labels up with the content beside the row. `ToggleButton` and `ToggleButtonGroup` in `src/ui/aria/` render with the same two classes.

`LinkButton` in `src/ui/` renders a link that looks like a `Button`. It takes the props of React Aria's `Link` and a `variant`, which is `primary` or `secondary`. Use it for a link in a row of buttons, such as Edit on a note. To link to a route, wrap it with the router's `createLink`, which adds the `to`, `params`, and `search` props.

`WhenVisible` in `src/ui/` delays rendering a slow child, such as a chart, until the reader scrolls near it. It reserves `height` pixels and uses an `IntersectionObserver` to render the child the first time the box comes within 200 px of the viewport. After that the child stays rendered, so scrolling back doesn't draw it again.

Vite compiles each CSS Module and gives its class names unique suffixes. TypeScript reads a module's class names from `Name.module.d.css.ts`, which [typed-css-modules](https://github.com/Quramy/typed-css-modules) writes. After you add, rename, or remove a class, run `pnpm --filter @airway/web css-types` and commit the changed file. `pnpm typecheck` fails when a committed file doesn't match its CSS Module.

### React Aria registry components

[React Aria](https://react-aria.adobe.com) publishes its components as a [shadcn](https://ui.shadcn.com/docs/cli) registry. The shadcn CLI copies a component's code and CSS into the repo, along with the components that it uses, and installs the component's dependencies. `components.json` sets the registry's URL and configures the CLI to write every copied file to `src/ui/aria/`. The copied files import each other as `@/ui/aria/<Name>`, which `tsconfig.json`, Vite, and the browser tests resolve to `src/ui/aria/<Name>`.

The copied CSS reads the registry's theme variables, such as `--text-color` and `--spacing-3`. `src/ui/aria/theme.css` sets each theme variable to a token, and `src/ui/aria/utilities.css` styles the shared button, indicator, and field classes with tokens.

Oxlint and Oxfmt skip `src/ui/aria/`, so the copied code stays in the registry's formatting, and a diff against a newer copy shows no formatting changes. TypeScript and stylelint still check it.

The registry names its plain-CSS components `css-<name>`, such as `css-button`, `css-togglebuttongroup`, and `css-gridlist`. To add a component, run this in `packages/web`, with a shadcn version at least a day old. Leave off `--overwrite`, and answer no if the CLI asks to overwrite `theme.css` or `utilities.css`, because the registry's versions would replace the ones that use our tokens.

```sh
pnpm dlx shadcn@4.24.0 add @react-aria/css-<name>
```

Then:

1. Run `git diff` on the new files. The shadcn CLI drops repeated words from string attributes, so `viewBox="0 0 12 12"` comes out as `viewBox="0 12"`. Restore those strings from the registry's JSON at `https://react-aria.adobe.com/registry/css-<name>.json`.
2. Run `pnpm typecheck`. Our tsconfig turns on `exactOptionalPropertyTypes`, so the typecheck fails on `prop={value}` when `value` can be `undefined`. Pass the prop as `{...(value === undefined ? {} : {prop: value})}`.
3. Run `pnpm lint`. For each literal that stylelint reports, substitute a token: a color token for a color, `var(--space-*)` for spacing, `var(--duration)` for a transition, `var(--radius)` for a corner, and `calc(-1 * var(--rule-width))` for a 1 px overlap. When the component reads a registry variable that `theme.css` doesn't set yet, set the variable to a token in `theme.css`.
4. If you added a color token for the component, add it to the contrast test.

### Date and time components

`src/ui/aria/` has six registry components for entering dates and times: `DateField`, `TimeField`, `DatePicker`, `DateRangePicker`, `Calendar`, and `RangeCalendar`. They take and return [`@internationalized/date`](https://react-aria.adobe.com/internationalized/date/) values, but the rest of the app uses Temporal. `src/lib/dates.ts` converts between the two types:

| From | To | Function |
|---|---|---|
| `Temporal.PlainDate` | `CalendarDate` | `toCalendarDate` |
| `CalendarDate` | `Temporal.PlainDate` | `fromCalendarDate` |
| `Temporal.PlainTime` | `Time` | `toTime` |
| `Time` | `Temporal.PlainTime` | `fromTime` |

For example, a page with a date picker for a night passes `toCalendarDate(night)` as the picker's `value` and calls `fromCalendarDate(value)` in `onChange`. `fromCalendarDate` converts a date in another calendar, such as the Japanese calendar, to the same day in the ISO calendar. `Time` has millisecond precision, so `toTime` drops a `PlainTime`'s microseconds and nanoseconds.

The fields format dates and times for the browser's locale, so in US English they show `11/24/2026` and a 12-hour clock with an AM/PM segment.

`Table` draws rules like the app's sections, in place of the registry's border and zebra stripes. A solid rule runs under the header, a dotted rule between rows, and a solid rule above a footer row. Column headers are muted label text.

`Tab` marks the current tab with bold, underlined text, like the current link in the header, in place of the registry's sliding selection indicator.

`GridList` draws a list with a dotted rule above each item, like the table's rows, in place of the registry's grid of cards. When the pointer is over an item that has an action, the item shows the selected-row background.

`Tag` draws a rectangle as tall as a control, with a button's border, in place of the registry's small pill. It also takes a `ref`, so a popover can open under a tag.

Two changes to the copied date components fix errors that the axe accessibility checker reports. `DatePicker` and `DateRangePicker` wrap the calendar in a `Dialog` so that the popover has an accessible name. Each calendar's `<header>` has `role="presentation"`, because a `<header>` inside the calendar would otherwise be a second banner landmark.

## Component gallery

The gallery is a [Storybook](https://storybook.js.org) of every component and page state, built from the stories in `packages/web/stories/`. Run `pnpm storybook` and open http://localhost:6006. The gallery follows the device's light or dark setting.

A story file renders one component in its main states, one story per state. Story files mirror `src/`: the stories for `src/ui/aria/Button.tsx` go in `stories/ui/aria/Button.stories.tsx`. When you add a component or a page state, add a story for it. Each overlay, such as Select or Dialog, has a story that renders it open. The story either sets a prop such as `defaultOpen` or opens the overlay in its `play` function. The story for a component that renders router links, such as `AppShell`, uses the `withRouter` decorator from `stories/support/router.tsx`.

Storybook loads `vite.config.ts`, so stories build like the app, with the React Compiler, the `@/` alias, and CSS Modules. `.storybook/main.ts` drops the plugin that starts the server. `.storybook/preview.tsx` imports `base.css` and adds the page gutter around each story. Docgen, which reads prop types for the Controls panel, is off because it needs the TypeScript 6 API. The Controls panel lists only the props that a story sets.

`pnpm test:browser` runs each story as a test in Chromium, through Storybook's Vitest addon. A story fails when it throws, when its `play` function fails, or when [axe](https://github.com/dequelabs/axe-core) finds an accessibility violation. After each story, `takeScreenshots` saves screenshots of it to `tests/__screenshots__/` at desktop and phone widths, in light and dark. Each file is named `<story id>-<viewport>-<scheme>.png`, such as `ui-aria-button--primary-phone-dark.png`. CI uploads that folder, so a PR's screenshots come from its stories. Browser tests that check behavior stay in `tests/`.

Only `pnpm storybook` and `pnpm test:browser` build the gallery, so the web build and the image leave it out.

## The React Compiler

The build runs the React Compiler through Babel. The compiler adds `useMemo` and `useCallback` where they help, so we don't write them by hand. Code has to follow the [Rules of React](https://react.dev/reference/rules), and lint reports code that breaks them.

## Lint

`oxlint.web.ts` turns on every rule in Oxlint's `react` and `jsx-a11y` plugins for `packages/web`, and reports each as an error. That includes the React Compiler rules, which Oxlint turns off by default. The file turns a few rules off and gives the reason for each. It turns off every `react-perf` rule, because the React Compiler memoizes what those rules flag. It also turns off `react/react-in-jsx-scope`, `react/jsx-no-literals`, `react/forbid-component-props`, `react/jsx-max-depth`, and `react/jsx-props-no-spreading`.

## Content-Security-Policy

The server's policy comes from `@airway/contract/csp`. The policy lets the page load resources only from airway itself, and it blocks inline scripts, inline styles, plugins, and framing. Vite's dev server leaves the policy header out, because hot reload needs inline scripts.

React Aria adds two `<style>` elements at runtime. `usePress` adds a `touch-action` rule for pressable elements, and `usePreventScroll` adds an `overscroll-behavior` rule while a modal is open on iOS. The policy allows them through a nonce. A nonce is a random value that the policy lists in `style-src`. The browser applies a `<style>` element only when the element's `nonce` attribute matches that value. React Aria reads the `nonce` for both elements from the `<meta property="csp-nonce">` tag.

At build time, Vite's `html.cspNonce` option adds the meta tag to `index.html` and sets the placeholder `CSP_NONCE` as the `nonce` attribute of the meta tag and of every script and stylesheet tag. Each time the server sends `index.html`, it:

1. generates a fresh nonce;
2. replaces the placeholder with the nonce;
3. sets the response's policy to `pageCsp(nonce)`, which adds the nonce to `style-src`.

The server sends every other response with `CSP`, whose `style-src` allows only `'self'`.

In dev, the placeholder stays in the page. The browser still applies every style, because the dev server leaves out the policy header. `vite preview` sends `pageCsp(CSP_NONCE)` with every response, so the build runs under the page's policy with the placeholder as its nonce.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  B->>S: GET /explore
  S->>S: nonce = 16 random bytes, base64
  S-->>B: index.html with nonce in the meta tag<br/>CSP style-src 'self' 'nonce-…'
  B->>B: React Aria adds <style nonce="…">, and the browser applies it
```

