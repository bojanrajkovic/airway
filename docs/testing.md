# Testing

Tests go where logic can be wrong: parsing, scoring, time math, the SQL path, permissions, and data writes. Don't test trivial wiring, such as "this file exists" or "this route is registered". Every test uses synthetic data; real CPAP data never goes in the repo.

## Running tests

`vitest.config.ts` defines the Vitest projects:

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

`pnpm db:up` runs Postgres in Podman or Docker, published on `127.0.0.1:54318` with the password `airway`, and returns once it accepts connections. `pnpm db:down` stops the container and removes it along with its data. Because the data is disposable, this Postgres and the one in `ci.yml` run with `fsync` off. With `fsync` on, test files that write at the same time can wait seconds for the disk, and their tests time out. To use another server, set `AIRWAY_TEST_POSTGRES_URL` to a URL that connects to an existing database as a role that can create databases.

## Browser tests

A browser test is a `*.browser.test.tsx` file in `packages/web/tests/`. It renders components in a real Chromium, through Vitest's browser mode and Playwright. Before the first run, install Chromium with `pnpm exec playwright install chromium`; CI runs in Playwright's image, which includes Chromium.

Chromium runs in the `Asia/Tokyo` time zone for both browser tests and stories. Tests set home zones other than Tokyo, so a test fails when code formats a time in the device's zone instead of the home zone.

The web app formats dates, times, and numbers for the browser's locale. The tests expect US English text, so Chromium and the unit tests both use US English on every machine. A test for another locale mocks `navigator.language` itself.

A chart redraws when its font finishes loading. Each browser test file and each story loads the page's fonts before its tests run, so no chart redraws in the middle of a test.

Media that a test emulates, such as reduced motion, applies to the whole tab, and one tab runs several test files. Each browser test file resets the emulated media after its tests.

`pnpm test:browser` also runs each story in the [component gallery](web.md#component-gallery) as a test. [Web](web.md#component-gallery) lists what fails a story.

The command runs Vitest once for the browser tests and then, if they pass, once for the stories. The two runs are separate because, when one Vitest process runs both the `browser` and `storybook` projects, the first click in a small test file can fail with `Frame was detached` or `Cannot find "vitest-iframe" on the page` ([vitest#11876](https://github.com/vitest-dev/vitest/issues/11876)).

To save screenshots from a browser test, call `takeScreenshots(name)` from `packages/web/tests/support/`. It saves desktop and phone shots in light and dark to `tests/__screenshots__/`. git ignores the screenshots; CI uploads them as the `screenshots` artifact for PR comments. Nothing compares them.

## Image tests

`tests/image.image.test.ts` starts the built image with [testcontainers](https://node.testcontainers.org) the way the pod runs it: read-only, as UID 65532, with a tmpfs `/tmp`. It checks only for problems that building the image can cause, such as a missing production dependency, migration, or worker file. The other tests check everything else against the source.

The image test needs Postgres, like the database tests. Run it on Linux, because the container reaches Postgres on `127.0.0.1` through host networking. Docker Desktop on macOS runs containers in a VM, where `127.0.0.1` is the VM's own address.

Build the image, then point `AIRWAY_IMAGE` at it:

```sh
docker build -t localhost/airway:dev .
AIRWAY_IMAGE=localhost/airway:dev pnpm test:image
```

If you use Podman, start its socket with `systemctl --user start podman.socket`, then also set `DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock` and `TESTCONTAINERS_RYUK_DISABLED=true`. Ryuk, the container that testcontainers uses to clean up, needs the Docker socket mounted, which rootless Podman doesn't allow.

## End-to-end tests

An end-to-end test is a `*.spec.ts` file in `tests/e2e/`. Playwright opens the web app in Chromium, and the app calls a real server that uses a real database.

`pnpm test:e2e` builds the server and the web app, then starts the server on synthetic nights and runs the tests. It needs Postgres, either from `pnpm db:up` or at the URL in `AIRWAY_TEST_POSTGRES_URL`. The server listens on port 3900. Set `AIRWAY_E2E_PORT` to use another port.

To write a spec:

- Import `test` and `expect` from `tests/e2e/fixtures.ts`. That `test` fails when the page violates the [Content-Security-Policy](web.md#content-security-policy). It also empties the notes, findings, short links, and query history before each test, so a test can leave them behind. The tests share one database, so they run one at a time.
- To check telemetry, query the collector in `tests/e2e/collector.ts`, which stores the spans and logs that the server and the browser send. All the tests share one collector, so filter by trace ID.
- Build URLs from `syntheticOptions()` and `lastNight()` in `tests/e2e/server.ts`. The synthetic nights end yesterday, so their dates change every day.
- Expect times in `America/Chicago`, the server's home zone. Chromium runs in `Asia/Tokyo`, so a page that formats a time in the device's zone shows a different hour and fails its test.

Playwright saves a failed test's trace in `test-results/`. Open it with `pnpm exec playwright show-trace <trace.zip>`. The server's log is `test-results/server.log`. When the CI job fails, it uploads the folder as the `e2e-results` artifact.

## Real-data check

`pnpm check:real` rebuilds derived from your real CPAP data folder and compares the counts with the ones saved from an earlier run. Run it before any ingest change merges, because real folders contain files and values that the synthetic folders lack. CI skips it. Its output contains only counts.

It reads settings from `.env` and then `.env.example`, as `pnpm dev` does. Set `AIRWAY_CPAP_DATA_PATH`, the patient, and the time zone in `.env`. It needs Postgres running from `pnpm db:up`. It rebuilds into a throwaway database and drops that database afterward. The test computes nights in its own thread instead of in worker threads, so a large folder takes a few minutes.

```sh
pnpm db:up
pnpm check:real      # compares with ~/.config/airway/expected-counts.json
pnpm check:real -u   # overwrites the file with the new counts after an intended change
```

The expected file contains `failedNights` and the counts that `countDerived` returns ([Operations](operations.md#rebuild-by-hand)). The first run writes it. Later runs fail on any difference and print a diff of the counts. Set `AIRWAY_EXPECTED` to store the file somewhere else. If any file in the folder changed in the last 2 minutes, the rebuild fails with `str_not_ready`. Wait 2 minutes and run it again.
