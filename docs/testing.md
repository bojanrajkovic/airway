# Testing

Tests go where logic can be wrong: parsing, scoring, time math, the SQL path, permissions, and data writes. Don't test trivial wiring, such as "this file exists" or "this route is registered". Every test uses synthetic data; real CPAP data never goes in the repo.

## Running tests

Vitest runs six projects, all defined in `vitest.config.ts`:

| Project | Command | What it runs |
|---|---|---|
| `unit` | `pnpm test` (also part of `pnpm check`) | Every `*.test.ts` and `*.test.tsx` except telemetry, database, browser, image, and real-data tests |
| `telemetry` | `pnpm test` (also part of `pnpm check`) | Every `*.telemetry.test.ts`, each file isolated |
| `db` | `pnpm test:db` | Every `*.db.test.ts` and `*.db.test.tsx`, against a real Postgres |
| `browser` | `pnpm test:browser` | Every `*.browser.test.ts` and `*.browser.test.tsx` in `packages/web/tests/`, in Chromium |
| `storybook` | `pnpm test:browser` | Every story in `packages/web/stories/`, in Chromium |
| `image` | `pnpm test:image` | Every `*.image.test.ts`, against a built image |
| `real` | `pnpm check:real` | Every `*.real.test.ts`, against your real CPAP data folder |

Outside Vitest, `pnpm test:e2e` runs every `*.spec.ts` file in `tests/e2e/` with Playwright, against the built server ([End-to-end tests](#end-to-end-tests)).

Vitest runs the files, and the tests inside each file, in a random order, so a test that needs another test to run first fails. A failing run prints its seed, and `pnpm test --sequence.seed=<seed>` replays that order.

To save time, the `unit` project shares one module registry across files instead of starting a fresh registry for each file. A test that sets up process-wide state, such as an OpenTelemetry SDK that registers global providers, would leak that state into other files. Such tests are named `*.telemetry.test.ts`, and the `telemetry` project runs each file with its own module registry.

## Telemetry tests

A telemetry test calls `inMemoryTelemetry()` from `@airway/testing/telemetry` at the top level of the file. `inMemoryTelemetry()` starts an OpenTelemetry SDK before the file's tests run, shuts the SDK down after the last test, and returns what the file's code recorded:

```ts
import { inMemoryTelemetry } from "@airway/testing/telemetry";

const { spans, metricReader, metricExporter } = inMemoryTelemetry();

it("records a span", () => {
  // spans.getFinishedSpans() holds every ended span; spans.reset() clears them.
  // metricReader.collect() reads metrics recorded since the last collect.
});
```

Pass `instrumentations` to test an instrumentation's settings, as `packages/server/tests/instrument.telemetry.test.ts` does for inbound HTTP.

## Where tests go

A package's tests live in its `tests/` folder and mirror `src/`: the tests for `src/query/compile.ts` go in `tests/query/compile.test.ts`. The `tests/` folder has its own `tsconfig.json`, so the Node types that the test helpers bring in never reach `src`. The repo's own tooling tests, such as the lint fixture test, live in the top-level `tests/`.

When more than one package's tests need a helper, it goes in `@airway/testing`, and tests import it as `@airway/testing/<file>`. A helper that only one package uses, such as the server's `testCore()` or the web's screenshot helper, stays in that package's `tests/support/`.

To build an instant from a clock time in the home time zone, use `instantAt(zone, date, time)` from `@airway/testing/time`. `instantAt("America/New_York", "2030-03-10", "15:00")` returns the instant when New York clocks read 15:00 that day, so a test gives the local time instead of working out the UTC offset by hand.

## Database tests

A database test is named `*.db.test.ts` and imports `test` from `@airway/testing/postgres` instead of from Vitest. That `test` adds a `databaseUrl` fixture for an empty database that belongs to the test file. The URL's user is the admin user, `postgres`, which owns the database.

```ts
import { expect } from "vitest";
import { test } from "@airway/testing/postgres";

test("writes a row", async ({ databaseUrl }) => {
  // Connect to databaseUrl. Its database is empty, and no other test file uses it.
});
```

```mermaid
sequenceDiagram
  participant File as Test file
  participant Fixture as databaseUrl fixture
  participant PG as Postgres
  File->>Fixture: first test asks for databaseUrl
  Fixture->>PG: create database airway_test_<random>
  Fixture-->>File: URL, shared by the file's tests
  File->>PG: tests connect and run
  File->>Fixture: file finishes
  Fixture->>PG: drop database airway_test_<random> with (force)
```

The fixture drops the database with `force`, so the drop succeeds even when a test left a connection open.

### Postgres locally

`pnpm db:up` runs Postgres in Podman or Docker, published on `127.0.0.1:54318` with the password `airway`, and returns once it accepts connections. `pnpm db:down` stops the container and removes it along with its data. Because the data is disposable, this Postgres and the one in `ci.yml` run with `fsync` off. With `fsync` on, test files that write at the same time can wait seconds for the disk, and their tests time out. To use another server, set `AIRWAY_TEST_POSTGRES_URL` to a URL that connects to an existing database as a role that can create databases.

If the fixture can't connect within 3 seconds, it throws an `Error` that includes the Postgres host and has the `pg` connection error as its `cause`. The first database test fails with that error.

### Postgres in CI

CI's `Database tests` and `Image` jobs and the publish workflow run the same image as a service container. Three files pin it by digest: `scripts/db.sh`, `.github/workflows/ci.yml`, and `.github/workflows/publish.yml`. All three must name the same digest. Renovate updates them together.

## Browser tests

A browser test is a `*.browser.test.tsx` file in `packages/web/tests/`. It renders components in a real Chromium, through Vitest's browser mode and Playwright. The `browser` project's root is `packages/web`, because Vite resolves the React plugin's dependencies from the project's root and only `packages/web` installs React. Before the first run, install Chromium with `pnpm exec playwright install chromium`; CI runs in Playwright's image, which includes Chromium.

Chromium runs in the `Asia/Tokyo` time zone for both browser tests and stories. Tests set home zones other than Tokyo, so a test fails when code formats a time in the device's zone instead of the home zone.

The web app formats dates, times, and numbers for the browser's locale. The tests expect US English text, so Chromium's locale is US English. Node reads its locale from the machine's `LANG`, so `packages/web/tests/support/locale.setup.ts` sets `navigator.language` to US English before each unit test. A test for another locale mocks `navigator.language` itself or wraps a component in React Aria's `I18nProvider`.

`pnpm test:browser` also runs each story in the [component gallery](web.md#component-gallery) as a test. [Web](web.md#component-gallery) lists what fails a story.

The command runs Vitest once for the browser tests and then, if they pass, once for the stories. The two runs are separate because, when one Vitest process runs both the `browser` and `storybook` projects, the first click in a small test file can fail with `Frame was detached` or `Cannot find "vitest-iframe" on the page` ([vitest#11876](https://github.com/vitest-dev/vitest/issues/11876)).

Both projects rebuild Vite's dependency cache on each run. The rebuild adds about a second to the run. A cache from an earlier run can lack a package that source code has since started importing. Vite then adds the package mid-run and reloads the page, which fails every test in the running file.

`takeScreenshots(name)` in `packages/web/tests/support/` saves desktop and phone shots in light and dark to `tests/__screenshots__/`. After it resizes the page, it waits 100 ms for a chart that has just come into view to start. Then it waits until every chart is as wide as its container. git ignores the screenshots; CI uploads them as the `screenshots` artifact for PR comments. Nothing compares them.

## Image tests

`tests/image.image.test.ts` starts the built image with [testcontainers](https://node.testcontainers.org) the way the pod runs it: read-only, as UID 65532, with a tmpfs `/tmp`. Like the database tests, it needs Postgres, and it uses the same fixture to create a fresh database.

Before it starts the image, the test writes a synthetic CPAP data folder, mounts it read-only, and loads the folder's nights into `derived` with `loadDerived`. `loadDerived` writes the image's version to `derived.meta`, so startup skips the rebuild. A rebuild would first wait 2 minutes for the new files to settle. The container uses host networking to reach Postgres on `127.0.0.1`. It listens on a free port that the test picks.

The test waits for `/readyz` to return 200. A 200 shows that:

- the image ships the migrations and the night worker
- every production dependency resolves
- piscina starts with a read-only root filesystem

It then checks that the loaded nights are still in `derived` and that exactly one migration ran. Last, it checks that the server serves the page, its script, and the CSP header. Everything else is tested against the source.

Host networking works the same under Docker and Podman on Linux. Docker Desktop on macOS runs containers in a VM, where `127.0.0.1` is the VM's own address. Run the image test on Linux.

Build the image, then point `AIRWAY_IMAGE` at it:

```sh
docker build -t localhost/airway:dev .
AIRWAY_IMAGE=localhost/airway:dev pnpm test:image
```

If you use Podman, start its socket with `systemctl --user start podman.socket`, then also set `DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock` and `TESTCONTAINERS_RYUK_DISABLED=true`. Ryuk, the container that testcontainers uses to clean up, needs the Docker socket mounted, which rootless Podman doesn't allow.

## End-to-end tests

An end-to-end test is a `*.spec.ts` file in `tests/e2e/`. Playwright's test runner, `@playwright/test`, opens the web app in Chromium. The app calls a real server, which uses a real database. `playwright.config.ts` at the repo root configures the runner.

`pnpm test:e2e` builds the server and the web app, then runs the tests. It needs Postgres, either from `pnpm db:up` or at the URL in `AIRWAY_TEST_POSTGRES_URL`.

Before the first test, `tests/e2e/global-setup.ts` starts the server:

1. It creates an empty database with `createDatabase` from `@airway/testing/database`. The `databaseUrl` fixture calls the same function.
2. It writes a synthetic CPAP data folder for a child, with 10 nights plus every edge-case night, and loads those nights into `derived`. `syntheticOptions()` in `tests/e2e/server.ts` dates the 10 nights so that the last one is yesterday in the home zone. `summary.lastNight` reads that night. The edge-case nights follow on later dates. A spec builds its URLs from `syntheticOptions()` and `lastNight()`. `prepareCpapData` in `tests/support/cpap-data.ts` does this for the setup and for the image test. The server reads its version from `derived.meta`, sees that it matches, and skips the rebuild.
3. It starts `packages/server/dist/main.js` on port 3900 with auth off, the `America/Chicago` home zone, and a sample patient and author. `AIRWAY_E2E_PORT` picks another port.
4. It waits up to 60 seconds for `/readyz` to return 200.

After the last test, the setup stops the server, drops the database, and deletes the folder. The server's log goes to `test-results/server.log`.

Chromium runs in the `Asia/Tokyo` time zone with the US English locale, as in the browser tests. The server's home zone is `America/Chicago`, so a page that formats a time in the device's zone shows a different hour and fails its test.

Every spec imports `test` and `expect` from `tests/e2e/fixtures.ts`. That `test` adds a listener for the browser's `securitypolicyviolation` event on each page and fails the test when the page violates the [Content-Security-Policy](web.md#content-security-policy).

The tests share the server's database, so Playwright runs them one at a time, with one worker. Before each test, the `test` from `fixtures.ts` also empties the `notes` schema's tables: notes, findings, short links, and query history. A test can write notes and leave them in the database. The `test` connects to the database at the URL that the setup puts in the `AIRWAY_E2E_DATABASE_URL` environment variable.

A failed test keeps its trace in `test-results/`. `pnpm exec playwright show-trace <trace.zip>` opens it. Git ignores `test-results/`. When the job fails, CI uploads the folder as the `e2e-results` artifact.

### Flows that the tests cover

Each spec covers one area of the app:

- **Routes.** Every route on the built server renders the header and a heading.
- **App status.** The header shows the display name from `app.status`. `/` opens a trends range that ends on the last imported night. A 403 from the API shows the no-access panel.
- **Trends.** The Last night card shows the figures of the last night. A `night`-step range shows six tiles, and the AHI tile reports no data for the night without a DATALOG folder. The AHI tile opens its query in the explorer, and the browser loads the app once. Picking an event type sets `?events=` and labels the heatmap with that type.
- **Explorer.** A link to a query opens the explorer with the query's chart and results table. A click on a chart bucket lists the bucket's rows. The builder runs a new query and a query with a breakdown. The SQL view runs a statement, opens its short link, and adds the statement to the history.
- **Notes.** The test adds a note from `/notes/new`, and the trends page shows the note's marker. It then deletes the note, restores it with Undo, and deletes it again. A link with a night and a time range fills in the new note form, and a link with a time that doesn't parse opens an empty form with a notice.
- **Waveform viewer.** The viewer opens a noon-to-noon link at a stretch inside the night, loads the window, and shows the chart. The viewer lists the time without a recording for a stretch across two recordings. A turn of the wheel zooms in and changes the address, and a pan requests no recordings once the night has loaded. "Next event" moves the stretch to a later event. "Add note" opens the new note form with the stretch filled in, or with the time range that a drag across the lanes selected. A night that airway hasn't imported shows the not-found panel.
- **Drill-down.** One test follows the links from page to page. It clicks the AHI tile on the trends page, and in the explorer it changes the query to a count of events by type. It clicks the chart and then the first row of the bucket under the pointer, and checks that the waveform viewer opens at a 5-minute stretch around the row's event. "Add note" then opens the new note form with that stretch filled in, and after the test saves the note, the AHI tile counts it.
- **Agent tools.** The MCP SDK's client connects to the server's `/mcp` route over Streamable HTTP. `describe_datasets` lists the datasets. The short link from `run_query` opens the explorer with the rows that the agent received. `run_sql` on an unknown column returns Postgres's error message. `/notes` shows a note from `add_note` with the label "Agent for" and the local author's first name. The link from `save_finding` opens the finding with the rows that `run_query` returned.

## Real-data check

`pnpm check:real` rebuilds derived from your real CPAP data folder and compares the counts with the ones saved from an earlier run. Run it before any ingest change merges, because real folders contain files and values that the synthetic folders lack. CI skips it. Its output contains only counts.

It reads settings from `.env` and then `.env.example`, as `pnpm dev` does. Set `AIRWAY_CPAP_DATA_PATH`, the patient, and the time zone in `.env`. It needs Postgres running from `pnpm db:up`. It rebuilds into a throwaway database and drops that database afterward. The test computes nights in its own thread instead of in worker threads, so a large folder takes a few minutes.

```sh
pnpm db:up
pnpm check:real      # compares with ~/.config/airway/expected-counts.json
pnpm check:real -u   # overwrites the file with the new counts after an intended change
```

The expected file contains `failedNights` and the counts that `countDerived` returns ([Ingest](ingest.md#rebuild-command)). The first run writes it. Later runs fail on any difference and print a diff of the counts. Set `AIRWAY_EXPECTED` to store the file somewhere else. If any file in the folder changed in the last 2 minutes, the rebuild fails with `str_not_ready`. Wait 2 minutes and run it again.

## The lint fixture test

`tests/lint.test.ts` checks that the rules that its fixtures break still report. `tests/fixtures/lint/violations.ts` breaks the TypeScript rules, and `packages/web/tests/fixtures/lint/violations.tsx` breaks the React rules that Oxlint turns off by default. `packages/web/tests/fixtures/lint/violations.css` sets one literal per property that stylelint covers, and the test also lints `tokens.css` to check that its literals pass. [Development](development.md#lint-and-format) explains why the test exists.
