# Web

`packages/web` is a React 19 app built with Vite. `pnpm dev` serves it with hot reload and forwards requests for the server's paths, such as `/trpc`, to the server. `pnpm build` writes it to `packages/server/dist/public/`, where the server serves it.

## Routes

`src/router.tsx` defines the routes in code with [TanStack Router](https://tanstack.com/router). The root route renders the header, and each page renders below it.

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

The explorer and notes routes load their components lazily, so the other pages don't download the query builder or the Markdown renderer. A lazy route file exports only the component. The route's loader and its search params stay in `src/router.tsx`.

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

## Layout

Every page has three layouts:

| Width | Devices | Page gutter |
|---|---|---|
| Below 640 px | Phones | 16 px |
| 640 to 1023 px | Tablets in portrait | 24 px |
| 1024 px and up | Laptops, and tablets in landscape | 24 px |

Media queries can't read custom properties, so every stylesheet uses the literal breakpoints `@media (width >= 640px)` and `@media (width >= 1024px)`.

A page's heading row has 16 px above and below it. `AppShell` adds the space above, so leave the top margin off a page's first element.

A page shows `Pending` while it loads, `EmptyState` when it has no data, and `ErrorPanel` when it fails. All three are in `src/ui/`. The router renders `ErrorPanel` for an error that a route throws.

## Times and units

The server reads the home time zone from `AIRWAY_TIME_ZONE`, and the app shows every time in it, whatever the device's zone is. Components get the zone from `useHomeZone()` and format values with the functions in `src/lib/format.ts`.

Formats follow the browser's locale, `navigator.language`. React Aria's date and time fields read the same value, so text and fields match. A US English browser shows `7:42 AM`, and a British English browser shows `07:42`. A browser doesn't report the operating system's 24-hour setting, so a reader who wants the 24-hour clock sets the browser to a language that uses it. Labels and messages are in English in every locale.

When clocks fall back, an hour repeats, so times in it show the zone's abbreviation: `1:30 AM EDT`, then `1:30 AM EST`. The app looks up an abbreviation in US English and then in British English, whatever the browser's locale is. US English has abbreviations only for American zones, and British English adds European ones such as `BST` and `CET`. Any other zone shows its offset, such as `GMT+9`.

## Home screen

`public/manifest.webmanifest` lets a phone add airway to its home screen. The installed app loads every page from the server, so it needs a network connection.

A maskable icon fills its whole square, and the home screen crops it to a shape such as a circle. In every shape, a centered circle that's 80% as wide as the icon stays visible. The icon's "a" fits inside that circle, so one 512 px file is both the plain and the maskable icon.

The PNGs in `public/` are renders of `icon.svg`. After you change the SVG, render each PNG again at its size and commit it.

## Design tokens

`src/styles/tokens.css` defines every color, font size, spacing step, radius, and duration as a CSS custom property. Every other stylesheet reads them with `var()`. Fonts come from the device, because the [Content-Security-Policy](#content-security-policy) blocks fonts from other hosts.

Sections use the page background, without cards, shadows, or fills behind them. A solid rule separates sections, and a dotted rule separates rows. Color appears only on the event types, the heatmap, chart series after the first, the focus ring, and destructive actions.

### Using and adding tokens

`pnpm lint` runs stylelint, which requires `var()` for colors, font sizes, spacing, corners, and transition durations outside `tokens.css`. A size can use `calc()` over tokens, such as `calc(-1 * var(--space-8))`. `stylelint.config.js` lists the literals that it allows. Use a system color such as `Highlight` only inside `@media (forced-colors: active)`.

When no token fits, add one to `tokens.css`, with a dark value if it's a color.

`tests/styles/tokens.test.ts` checks pairs of tokens against the WCAG AA contrast ratios in the light and dark schemes. Every color is a token, so checking the tokens covers the rendered pages too. When you add a color token for text, an icon, a border, or a focus ring, add it to that test.

## Components

Our own components live in `src/ui/`, each with a CSS Module beside it. Components copied from the React Aria registry live in `src/ui/aria/` and keep their plain CSS files.

- For text that only screen readers should read, such as a chart's description, use `VisuallyHidden` from `react-aria-components/VisuallyHidden`.
- For a link in a row of buttons, such as Edit on a note, use `LinkButton`. To link to a route, wrap it with the router's `createLink`.
- For a row of tabs made of links, compose `tab` and `tabs` from `src/ui/Tab.module.css`. `ToggleButton` and `ToggleButtonGroup` in `src/ui/aria/` already use them.

TypeScript reads a CSS Module's class names from `Name.module.d.css.ts`. After you add, rename, or remove a class, run `pnpm --filter @airway/web css-types` and commit the changed file. `pnpm typecheck` fails when a committed file doesn't match its CSS Module.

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

### Our changes to the copied components

A newer copy of a component replaces our changes to it, so make them again:

- `DatePicker` and `DateRangePicker` wrap the calendar in a `Dialog`, so that the popover has an accessible name. The [axe](https://github.com/dequelabs/axe-core) accessibility checker reports an error without it.
- Each calendar's `<header>` has `role="presentation"`. Without the role, axe reports it as a second banner landmark.
- `Table`, `Tabs`, `GridList`, and `Tag` have our styles: rules between rows, bold and underlined tabs, and rectangular tags. They replace the registry's borders, stripes, cards, and pills.
- `Tag` also takes a `ref`, so that a popover can open under a tag.
- `ToggleButton` and `ToggleButtonGroup` render as tabs.

The date and time components take [`@internationalized/date`](https://react-aria.adobe.com/internationalized/date/) values, and the rest of the app uses Temporal. Convert between the two with the functions in `src/lib/dates.ts`.

## Component gallery

The gallery is a [Storybook](https://storybook.js.org) of every component and page state, built from the stories in `packages/web/stories/`. Run `pnpm storybook` and open http://localhost:6006. The gallery follows the device's light or dark setting.

A story file renders one component in its main states, one story per state. Story files mirror `src/`: the stories for `src/ui/aria/Button.tsx` go in `stories/ui/aria/Button.stories.tsx`. When you add a component or a page state, add a story for it. Each overlay, such as Select or Dialog, has a story that renders it open. For a component that renders router links, use the `withRouter` decorator from `stories/support/router.tsx`.

`pnpm test:browser` runs each story as a test in Chromium. A story fails when it throws, when its `play` function fails, or when axe finds an accessibility violation. Each story also saves screenshots to `tests/__screenshots__/` at desktop and phone widths, in light and dark. Each file is named `<story id>-<viewport>-<scheme>.png`, such as `ui-aria-button--primary-phone-dark.png`. CI uploads that folder, so a PR's screenshots come from its stories.

## The React Compiler

The build runs the React Compiler. The compiler adds `useMemo` and `useCallback` where they help, so we don't write them by hand. Code has to follow the [Rules of React](https://react.dev/reference/rules), and lint reports code that breaks them. `oxlint.web.ts` turns on every rule for React and accessibility, except the few that it lists with a reason.

## Content-Security-Policy

The server's Content-Security-Policy (CSP) lets the page load resources only from airway itself. It blocks inline scripts, inline styles, plugins, and framing.

React Aria adds two `<style>` elements at runtime, one for touch gestures and one that stops the page from scrolling behind a modal on iOS. The policy allows them through a nonce, a random value that the server creates for each page load. The browser applies a `<style>` element only when its `nonce` attribute matches the one in the policy. The build writes a placeholder into `index.html`, and the server replaces the placeholder in each response.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  B->>S: GET /explore
  S->>S: nonce = 16 random bytes, base64
  S-->>B: index.html with nonce in the meta tag<br/>CSP style-src 'self' 'nonce-…'
  B->>B: React Aria adds <style nonce="…">, and the browser applies it
```

Vite's dev server sends no policy, because hot reload needs inline scripts. `vite preview` sends the page's policy with the build, so test there. [Charts](charts.md#checking-the-csp) has the steps.
