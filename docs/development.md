# Development

## Setup

You need [mise](https://mise.jdx.dev) and a container runtime, [Podman](https://podman.io) or Docker. `mise install` installs the Node and pnpm versions pinned in `mise.toml`. `pnpm install` installs everything else.

## Scripts

| Script | What it does |
|---|---|
| `pnpm dev` | Vite's dev server for the web app. A Vite plugin builds the server with its rolldown config, runs the bundle with settings from `.env.example` and your `.env` ([Configuration](configuration.md)), and restarts it after each rebuild. A failed build leaves the last good server running |
| `pnpm storybook` | Opens the component gallery at http://localhost:6006 ([Web](web.md#component-gallery)) |
| `pnpm build` | Runs each package's `build`, which builds the web app into the server's `dist/public/` and bundles the server |
| `pnpm check` | Runs `typecheck`, `lint`, `format:check`, and `test`, reporting every failure instead of stopping at the first |
| `pnpm typecheck` | Runs `tsc` on the root project, then each package's own `typecheck` script |
| `pnpm lint` | Runs Oxlint with type-aware rules, then stylelint on the web app's CSS ([Web](web.md#design-tokens)) |
| `pnpm format` / `format:check` | `format` rewrites files with Oxfmt, and `format:check` only reports the files it would change |
| `pnpm test` | The unit tests |
| `pnpm test:db` | The database tests; start Postgres first |
| `pnpm test:browser` | The browser tests and the gallery's stories, in Chromium ([Testing](testing.md#browser-tests)) |
| `pnpm test:image` | The image tests, against the image in `AIRWAY_IMAGE` ([Testing](testing.md#image-tests)) |
| `pnpm test:e2e` | Builds the app, then runs the end-to-end tests against the built server ([Testing](testing.md#end-to-end-tests)) |
| `pnpm check:real` | Rebuilds derived from your real CPAP data folder in a throwaway database and compares the counts with saved ones ([Testing](testing.md#real-data-check)); run it before merging an ingest change |
| `pnpm db:up` / `db:down` | Start or stop Postgres in Podman or Docker |
| `pnpm synth --out <dir>` | Write a synthetic CPAP data folder ([Synthetic data](synthetic-data.md#pnpm-synth)) |

`pnpm dev`, `pnpm synth`, and the image build compile TypeScript into bundles with rolldown, and Node runs only the bundles, so code can use any TypeScript syntax, including enums and parameter properties.

## Workspace

airway is a pnpm workspace. To add a package, copy `package.json`, `tsconfig.json`, and `tests/tsconfig.json` from an existing package that runs where yours will. Copy from `derived` for the server, `web` for the browser, or `contract` for both.

An arrow points from a package to one that it imports:

```mermaid
flowchart TD
  web["web: the web app"] --> contract & edf
  server["server: the API, MCP, and ingest"] --> contract & derived & edf
  synthetic["synthetic: the generator for synthetic CPAP data"] --> contract & derived & edf
  derived["derived: the SQL and functions that create and fill the derived tables"] --> contract
  contract["contract: types and logic that the server and the web app share"] --> edf
  edf["edf: the reader and writer for EDF files"]
```

- `contract` reads the units of the dataset columns from the list of AirSense signals in `edf`, so `edf` can't import `contract`.
- `derived` is separate from the server so that `synthetic` can fill the derived tables without importing the server.
- `testing` contains the test helpers that several packages share. Only tests and scripts import `testing` and `synthetic`, so the image build leaves both out.

## Dependencies

Every dependency's version is written once, in the `catalog` in `pnpm-workspace.yaml`. Each `package.json` says `"catalog:"` instead of a version. Reviewers reject a version typed into a `package.json` by hand, because pnpm accepts it.

To add a dependency, run `pnpm add <name> --filter @airway/<package>`. pnpm adds it to the catalog with an exact version (`savePrefix: ""`) and points the package at it.

## Lint and format

Oxlint runs the rules, and tsgolint runs the type-aware ones with TypeScript 7, reading each file's nearest `tsconfig.json`. The config has two files:

- `oxlint.presets.ts` holds the rules of ESLint's recommended preset and typescript-eslint's `strictTypeChecked` and `stylisticTypeChecked` presets, translated for Oxlint.
- `oxlint.config.ts` holds airway's own rules, each with a comment saying why.

airway's own rules include:

- Declare object shapes with `type` instead of `interface`, and name return types instead of writing inline object shapes.
- Conditions are real booleans: `if (count > 0)`, never `if (count)`.
- Don't cast a value to a type that the compiler can't verify. Parse, narrow, or brand the value instead.
- Only the file that owns a branded type creates it. Its constructor casts behind a `typescript/no-unsafe-type-assertion` disable comment that says why. When you add a brand, add it to `BRANDS` in `oxlint.config.ts`, so no other file can create the brand, even with that comment.

Oxlint runs some rules through JavaScript plugins it marks as alpha. `tests/fixtures/lint/violations.ts` breaks a set of rules on purpose, including every rule that runs as an alpha plugin. `tests/lint.test.ts` lints that file and checks the exact count of violations per rule.

Oxfmt formats TypeScript, JSON, and YAML at a width of 100. It skips Markdown.

## Pull requests

[AGENTS.md](../AGENTS.md#pull-requests) has the rules for pull requests.
