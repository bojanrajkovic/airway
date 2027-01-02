# Web

`packages/web` is a React 19 app built with Vite. `pnpm dev` serves it with hot reload and forwards requests for the server's paths, such as `/trpc`, to the server. `pnpm build` writes it to `packages/server/dist/public/`, where the server serves it.

## Routes

`src/router.tsx` defines the routes in code with [TanStack Router](https://tanstack.com/router). The root route renders the header, and each page renders below it.

```mermaid
flowchart LR
  root["root: AppShell"] --> index["/ (redirects to /trends)"]
  root --> trends["/trends (redirects to a range)"]
  root --> range["/trends/$step/$from/$to"]
  root --> night["/night/$night (redirects to a range)"]
  root --> explore["/explore (lazy)"]
  root --> sql["/explore/sql (lazy)"]
  root --> share["/s/$code (lazy)"]
  root --> waveform["/waveform/$night/$from/$to"]
  root --> notes["/notes (lazy)"]
  notes --> newNote["/notes/new (lazy)"]
  notes --> note["/notes/$id (lazy)"]
  notes --> edit["/notes/$id/edit (lazy)"]
```

The explorer and notes routes load their components lazily, so the other pages don't download the query builder or the Markdown renderer. A lazy route file exports only the component. The route's loader and its search params stay in `src/router.tsx`.

While the trends page shows a picked night, the router [masks](https://tanstack.com/router/latest/docs/framework/react/guide/route-masking) the page's address. The address bar shows `/night/<date>`, but the browser's history entry stores the full address, with the range, the step, and the event type. That's why Back and a reload restore the whole page. A copied `/night/<date>` link contains only the night, so the `/night/$night` route sets the range.

The router's `search.strict` option is on. A link that keeps the current search params keeps only the ones that the next page's routes read.

The root route fetches `app.status`, which holds the home time zone, the device model, and the range of imported nights. Every route reads it from the route context as `status`. A navigation fetches it again once the copy is a minute old. When that request fails, the route keeps the copy it has, so the page still loads.

## API client

`src/api/trpc.ts` creates the client for the server's tRPC API.

Calls that start together share one request. `query.run` and `sql.run` each go in a request of their own, so a slow query doesn't delay the other calls. Code that requests a route outside tRPC, such as `/recordings`, uses the client's `fetch`, so a 401 from that route reloads the page too.

An identity-aware proxy such as Pomerium redirects a request that accepts HTML to its sign-in page, and `fetch` can't use that redirect. So the client accepts only JSON, and the proxy responds with 401 when the sign-in has expired. A page load does accept HTML, so reloading the page takes the person to the sign-in page:

```mermaid
sequenceDiagram
  participant P as Page
  participant X as Identity-aware proxy
  P->>X: GET /trpc/… (Accept: application/json)
  X-->>P: 401, because the sign-in expired
  P->>P: set a flag in sessionStorage, then reload
  P->>X: GET the page (Accept: text/html)
  X-->>P: redirect to the sign-in page
  Note over P,X: The person signs in, and the page loads again
  P->>X: GET /trpc/…
  alt 401 again
    X-->>P: 401
    P->>P: the flag is set, so show the error instead of reloading
  else any other response
    X-->>P: response
    P->>P: clear the flag
  end
```

## Telemetry

The web app sends OpenTelemetry traces and events when the server adds a `traceparent` tag to the page. [Browser telemetry](observability.md#browser-telemetry) describes the tag and how the data reaches the collector. Under `pnpm dev`, Vite serves the page without the tag, so telemetry is off.

Each page has one trace. The first page's trace starts with the server's request for the HTML, and each later page starts a new trace:

```mermaid
flowchart TD
  H["GET /* (server)"] --> D["documentLoad"]
  H --> P["page /notes"]
  P --> F["GET (browser)"]
  F --> T["GET /trpc/* (server)"]
  T --> Q["procedure and SQL spans"]
```

A page span is named after the route's pattern, such as `page /notes/$id`, and ends when the page's data has loaded. API calls that the page makes later are still children of its span. A navigation within the same route, such as a new date range on the trends page, continues the page's trace.

The app also sends these events as OTLP logs. Each event's `url.path` is the path that was open when the event was recorded:

- **Web vitals:** LCP (largest contentful paint), INP (interaction to next paint), CLS (cumulative layout shift), FCP (first contentful paint), and TTFB (time to first byte).  These events have no trace ID, so group them by path. In browsers that report soft navigations, `browser.web_vital.navigation_url` is the page that the value belongs to.
- **Errors:** uncaught errors, and errors that the router caught and showed on the page.
- **Route changes.**
- **Long animation frames:** each frame over 50 ms, with the scripts that ran in it. Use them to find slow renders. Only Chromium reports them.

An explorer URL's query string contains the whole query, so the app removes query strings from page and request URLs before it sends them.

`main.ts` downloads the SDK as a separate file, and only when the page has the tag. The SDK wraps `fetch` to trace requests, so it starts before the app's modules load. If the SDK isn't loaded or fails to start, the app's calls to the OpenTelemetry API do nothing.

## Layout

Every page has three layouts:

| Width | Devices | Page gutter |
|---|---|---|
| Below 640 px | Phones | 16 px |
| 640 to 1023 px | Tablets in portrait | 24 px |
| 1024 px and up | Laptops, and tablets in landscape | 24 px |

Tailwind's `sm:` variant applies from 640 px and `lg:` from 1024 px.

A page's heading row has 16 px above and below it. `AppShell` adds the space above, so leave the top margin off a page's first element.

A page shows `Pending` while it loads, `EmptyState` when it has no data, and `ErrorPanel` when it fails. All three are in `src/components/`. The router renders `ErrorPanel` for an error that a route throws.

## Times and units

The server reads the home time zone from `AIRWAY_TIME_ZONE`, and the app shows every time in it, whatever the device's zone is. Components get the zone from `useHomeZone()` and format values with the functions in `src/lib/format.ts`.

Formats follow the browser's locale, `navigator.language`. A US English browser shows `7:42 AM`, and a British English browser shows `07:42`. A browser doesn't report the operating system's 24-hour setting, so a reader who wants the 24-hour clock sets the browser to a language that uses it. Labels, messages, and the calendar's month and weekday names are in English in every locale.

When clocks fall back, an hour repeats, so times in it show the zone's abbreviation: `1:30 AM EDT`, then `1:30 AM EST`. The app looks up an abbreviation in US English and then in British English, whatever the browser's locale is. US English has abbreviations only for American zones, and British English adds European ones such as `BST` and `CET`. Any other zone shows its offset, such as `GMT+9`.

## Home screen

`public/manifest.webmanifest` lets a phone add airway to its home screen. The installed app loads every page from the server, so it needs a network connection.

A maskable icon fills its whole square, and the home screen crops it to a shape such as a circle. In every shape, a centered circle that's 80% as wide as the icon stays visible. The icon's "a" fits inside that circle, so one 512 px file is both the plain and the maskable icon.

The PNGs in `public/` are renders of `icon.svg`. After you change the SVG, render each PNG again at its size and commit it.

## Styling

The web app's design system is [shadcn/ui](https://ui.shadcn.com), styled with [Tailwind CSS](https://tailwindcss.com). shadcn isn't a package. Its CLI copies each component's source into the repo, and every component reads its colors, corner radius, and fonts from CSS variables in one stylesheet.

`src/styles/base.css` is that stylesheet, as `shadcn init` writes it for the nova preset with neutral colors. It changes the stock file in two ways. The dark values and Tailwind's `dark:` variant follow the device's color scheme, because airway has no theme switch. Animations and transitions end at once when the device asks for reduced motion. Keep the rest stock, so that components from shadcn and its community registries look right without edits.

`src/styles/tokens.css` has the colors that shadcn's theme lacks: event types, chart series, heatmap ramps, and chart markers. Each color in its `@theme` block has Tailwind utilities, such as `bg-series-1` and `text-event-central`. `tests/styles/tokens.test.ts` checks those colors against the WCAG AA contrast ratio for graphics, on the page and card backgrounds, in light and dark. When you add a color to the `@theme` block, add it to the test.

Style an element with Tailwind classes in its `className`. Use the theme's colors, such as `text-muted-foreground` and `bg-card`, and not literal colors, so the element follows light and dark mode. Oxfmt sorts the classes. Tailwind ignores a misspelled class without an error, so check the element in its rendered story.

Charts are in cards, except the waveform viewer's lanes, which share one time axis across the page's full width.

The app bundles the Geist font from `@fontsource-variable/geist`, because the [Content-Security-Policy](#content-security-policy) blocks fonts from other hosts.

`src/styles/typeset.css` is [shadcn's Typeset](https://ui.shadcn.com/docs/typeset). It styles the Markdown inside an element with the `typeset` class, which `NoteBody` sets on a note's body.

## Components

shadcn's components live in `src/components/ui/` and are built on the [Base UI](https://base-ui.com) primitives. Our own shared components live in `src/components/`. `components.json` configures the shadcn CLI. It sets the `base-nova` style, the folders that the CLI writes to, and the [coss](https://coss.com/ui) registry, which the number field comes from.

- To render a Base UI component as another element, pass the element to its `render` prop, such as `<PopoverTrigger render={<Button variant="outline" />}>`.
- For a link that looks like a button, such as Edit on a note, set `className={cn(buttonVariants({ variant }))}` on the link. `buttonVariants` returns both `border-transparent` and the outline variant's border color, and `cn` removes `border-transparent`. Without `cn`, the link's border is transparent. Don't pass a link to `Button`'s `render` prop, because Base UI sets `role="button"` on the link.
- For a link in a row of tabs, use the `TAB_LINK` classes from `src/components/tabLink.ts`.
- For a button that deletes or removes something, use `variant="outline"` with the `text-destructive` class. The `destructive` variant's red text on its red tint fails axe's contrast check.
- For a removable tag, such as a filter in the explorer, use `Chip` from `src/components/`. To pick several values from a fixed list, such as the note categories, use `Combobox` with `ComboboxChips`.
- For text that only screen readers should read, such as a chart's description, use Tailwind's `sr-only` class.
- To pick one day, use `DatePicker` from `src/components/`, whose `value` and `onChange` use `Temporal.PlainDate`. The calendar itself takes JavaScript `Date` values, so convert to and from Temporal with the functions in `src/lib/dates.ts`.

### Adding a shadcn component

Run this in `packages/web`, with a shadcn version at least a day old. For a component from a community registry, put the registry's prefix before the name, such as `@coss/number-field`.

```sh
pnpm dlx shadcn@4.24.1 add <name>
```

When the CLI asks to overwrite a file that's already in `src/components/ui/`, answer no. A newer copy would replace [our changes](#our-changes-to-the-copied-components).

Then run `pnpm typecheck`. Our tsconfig turns on `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature`, and the typecheck fails where shadcn's code breaks them. Fix each error in the copied file with the smallest change. Oxlint and Oxfmt skip `src/components/ui/`, so the copied code keeps the CLI's formatting, and a diff against a newer copy shows only shadcn's changes and ours.

### Our changes to the copied components

A newer copy of a component replaces our changes to it, so make them again:

- `sonner.tsx` passes `theme="system"` and doesn't import `next-themes`, because airway follows the device's color scheme.
- `calendar.tsx` reads each modifier with bracket access, and its `locale` prop accepts `undefined`, so that it passes the typecheck.
- `calendar.tsx` labels each day's button with the full date, such as `Tue, Nov 24, 2026`. react-day-picker's own label writes the day as `24th`. axe compares whole words, so it reports that the label doesn't contain the button's text, `24`.
- `calendar.tsx` defines its two `String.raw` class names as constants outside the component, because the [React Compiler](#the-react-compiler) can't compile a component that contains a tagged template with a backslash.
- `combobox.tsx` labels each tag's remove button with the tag's text, such as `Remove illness`. shadcn's button contains only an icon, so axe reports a button without a name.
- `number-field.tsx` imports `cn` and `Label` from our paths, not from coss's.

## Component gallery

The gallery is a [Storybook](https://storybook.js.org) of every component and page state, built from the stories in `packages/web/stories/`. Run `pnpm storybook` and open http://localhost:6006. The gallery follows the device's light or dark setting.

A story file renders one component in its main states, one story per state. Story files mirror `src/`: the stories for `src/components/ResultTable.tsx` go in `stories/components/ResultTable.stories.tsx`. When you add a component or a page state, add a story for it. Don't write stories for shadcn's components, because each feature's stories render the components that the feature uses. When a feature opens an overlay, such as a popover with a form, give it a story that renders the overlay open. For a component that renders router links, use the `withRouter` decorator from `stories/support/router.tsx`.

`pnpm test:browser` runs each story as a test in Chromium. A story fails when it throws, when its `play` function fails, or when axe finds an accessibility violation. Each story also saves screenshots to `tests/__screenshots__/` at desktop and phone widths, in light and dark. Each file is named `<story id>-<viewport>-<scheme>.png`, such as `components-resulttable--bars-phone-dark.png`. CI uploads that folder, so a PR's screenshots come from its stories.

## The React Compiler

The build runs the React Compiler. The compiler adds `useMemo` and `useCallback` where they help, so we don't write them by hand. The build fails when the compiler can't compile a component or hook. By default, the compiler would skip that code silently, and React would run it without memoization. Code has to follow the [Rules of React](https://react.dev/reference/rules), and lint reports code that breaks them. `oxlint.web.ts` turns on every rule for React and accessibility, except the few that it lists with a reason.

## Content-Security-Policy

The server's Content-Security-Policy (CSP) lets the page load scripts, styles, images, and fonts only from airway itself. It blocks inline scripts, plugins, and framing.

The policy allows inline styles. Component libraries add `<style>` elements at runtime. If the policy blocked inline styles, the browser would apply a `<style>` element only when its `nonce` attribute matched a nonce in the policy. Some libraries can't set that attribute, so airway would need a workaround for each of them.

If a bug makes the page render a note or a series name as markup, that markup can restyle the page. It can't run a script or load anything from another origin, because the policy's other directives still apply.

Vite's dev server omits the policy, because hot reload needs inline scripts. `vite preview` sends the policy with the build, so test there.
