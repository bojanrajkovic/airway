# Explorer

This doc describes the explorer page, its links, and the query history.

## Layout

`ExplorerLayout` (`src/explore/ExplorerLayout.tsx`) lays out the page's areas and contains only markup and CSS. The route passes each area's content as a prop.

```mermaid
flowchart LR
  subgraph page["page column"]
    direction TB
    title["title row: Explore, Builder | SQL"] ~~~ editor["editor area"] ~~~ actions["action row"] ~~~ results["results area"]
  end
  page ~~~ panel["side panel: Rows | History"]
```

- The title row has the `<h1>` and two links. Builder goes to `/explore`, and SQL goes to `/explore/sql`. The link to the current view has `aria-current="page"`. Builder and SQL are links instead of tabs because each view has its own URL.
- The editor area holds the query editor. Both routes leave it empty until the builder and the SQL editor exist.
- The action row is under the editor area.
- The results area shows the "No results yet" empty state until the explorer loads results.
- The side panel (`src/explore/SidePanel.tsx`) has the Rows and History tabs. Each tab shows one placeholder sentence.

The `/explore` and `/explore/sql` routes both render `ExplorerPage` (`src/explore/ExplorerPage.tsx`), which passes each area its content. When `/explore` can't read `q`, the route renders the `<h1>` and the [unreadable-link panel](#url-state) in place of the layout.

The side panel has three placements:

| Viewport width | Placement | How it opens |
|---|---|---|
| 1024 px and wider | A 340 px column on the right, with a rule on its left | Always shown |
| 640–1023 px | A drawer on the right edge, up to 420 px wide | The "Rows and history" button at the right end of the action row |
| Below 640 px | A sheet at the bottom, 75% of the viewport tall | The same button |

`ExplorerLayout` reads the width with `useMediaQuery("(width >= 1024px)")` from `src/lib/useMediaQuery.ts`. At 1024 px and wider it renders the panel in an `<aside>`. Below that it renders the button, which opens the same `SidePanel` in the `Modal` and `Dialog` from `src/ui/aria/`. A modal traps focus and dims the page behind a scrim, and the docked column must leave focus and the page alone. CSS can't turn focus trapping on or off, so `ExplorerLayout` chooses between the two in React. CSS places the modal as the drawer or the sheet. The dialog closes with its × button, with Escape, or with a tap outside it, and focus returns to the "Rows and history" button.

## URL state

`/explore` reads its query from the `q` search param. `q` is the query's [canonical JSON](query.md#canonical-form), percent-encoded, as `toExploreUrl` writes it.

```mermaid
flowchart TD
  url["/explore?q=text"] --> parse["parseSearch keeps q as text"]
  parse --> read["readExploreQuery(q)"]
  read -->|no q| fresh["the page with a new query"]
  read -->|valid spec| canonical{"q is the spec's canonical JSON?"}
  canonical -->|no| redirect["redirect, replacing the history entry, to the canonical q"]
  canonical -->|yes| page["the page with that spec"]
  read -->|unreadable| panel["the unreadable-link panel"]
```

TanStack Router's default parser would turn a JSON `q` into an object, and its default writer would quote JSON text a second time. `parseSearch` and `stringifySearch` in `src/explore/search.ts` keep `q` as text both ways. Because `q` stays text, the unreadable-link panel can show the query text from the link. For a spec, the page writes the same URL that `toExploreUrl(spec)` returns, so a link that the server builds opens unchanged. The router's default parser and writer handle every other param, such as Trends' `?events=`.

`readExploreQuery(q)` wraps `parseExploreQuery` and returns one of three kinds:

| Kind | When | Holds |
|---|---|---|
| `new` | There's no `q` | Nothing |
| `spec` | `q` is a valid spec | The spec |
| `unreadable` | `q` isn't JSON or isn't a valid spec | The raw text and the issues |

The `/explore` route's `beforeLoad` reads `q` and puts the result in the route's context. When `q` is a valid spec in another form, such as with its keys in another order, `beforeLoad` redirects to the canonical `q` and replaces the history entry, so the Back button skips the old URL.

When `q` can't be read, `UnreadableQuery` (`src/explore/UnreadableQuery.tsx`) renders a panel under the page's `<h1>`. The panel shows:

- each issue, with its path
- the query text from the link
- a "Start a new query" link to `/explore`

The panel has `role="alert"`, so a screen reader announces it.

## Links

A query has two links, both made from its [canonical form](query.md#canonical-form).

| Link | Form | Made by |
|---|---|---|
| Full | `/explore?q=<canonical JSON>`, percent-encoded | `toExploreUrl(spec)` in `@airway/contract/query/link` |
| Short | `/s/<code>` | `shortCode(target)` in `@airway/contract/query/short-code` |

The full link contains the whole query. A person or an agent can read and edit it. The page parses the query from the link without a database lookup. A full link is capped at 4,000 characters of path and query. Node rejects a request whose headers, request line included, exceed 16 KB in total. The 4,000-character cap reserves the rest of that 16 KB for cookies and the identity proxy's headers. When a spec's link would be longer than the cap, `toExploreUrl` returns `too_long`, and the short link is the link to share.

`parseExploreQuery(q)` reads a link's decoded `q`. When the text isn't JSON or isn't a valid spec, the error includes the raw text and the issues, so the page can show the text of the bad link.

## Short codes

A short code is ten characters of lower-case Crockford base32 (no `i`, `l`, `o`, or `u`), taken from the SHA-256 of its target. A target is a builder spec or a SQL statement.

- `shortCode` always returns the same code for the same query, because it hashes the canonical JSON.
- The hash covers the target's kind, so a spec and a SQL text never share a code.
- A SQL statement is hashed as written, apart from white space at its ends.

Ten characters are 50 bits. airway supports a single patient, so it stores few enough links that a collision is unlikely. `code` is the primary key of `notes.short_links`, so inserting a code that's already stored fails.
