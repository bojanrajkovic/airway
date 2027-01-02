# Configuration

The server reads every setting from environment variables, once, at startup. `packages/server/src/config.ts` parses them with zod. The one other reader of `process.env` is `packages/server/src/instrument.ts`, which starts OpenTelemetry before the server starts. It reads `AIRWAY_VERSION`, `AIRWAY_GIT_SHA`, and the standard `OTEL_*` variables ([Observability](observability.md#telemetry-startup)). If a setting is missing or malformed, the server lists what's wrong with each bad setting and exits before it listens.

In development, `pnpm dev` loads `.env.example`, then `.env` if it exists, so your own `.env` overrides the synthetic defaults. git ignores `.env`. Leave `PORT` at 3000 in development, because Vite's proxy forwards requests for the server's paths, such as `/trpc`, to port 3000.

| Variable | Required | Format | What it's for |
|---|---|---|---|
| `DATABASE_URL` | yes | `postgres://` URL | Connects airway to Postgres. The URL's user must be able to create schemas. |
| `DATABASE_READ_URL` | no, `DATABASE_URL` | `postgres://` URL | Connects to another Postgres server that replicates the database, such as a standby. The [pools](server.md#database-pools) for the web app's and agents' queries use this URL. The URL's host name can resolve to several servers, and one of them can be the primary |
| `AIRWAY_PATIENT_NAME` | yes | 1 to 80 characters | Shown in the app's header and the MCP instructions |
| `AIRWAY_PATIENT_BIRTH_DATE` | yes | `YYYY-MM-DD` | Picks the scoring rules ([Scoring](scoring.md)) |
| `AIRWAY_ADULT_RULES_FROM_13` | no, `false` | `true` or `false` | Scores ages 13 to 17 with adult rules |
| `AIRWAY_TIME_ZONE` | yes | a place's zone name, such as `America/Chicago`; not a fixed offset such as `-05:00` or `UTC` | The home time zone. airway uses it for night boundaries, the data-missing cutoff, every time the app shows, and the CPAP's clock, described below |
| `AIRWAY_CPAP_DATA_PATH` | yes | absolute path | The folder holding a read-only copy of the CPAP's SD card |
| `AIRWAY_DATA_MISSING_CUTOFF` | no, `15:00` | `HH:MM`, home time | The time of day after which a used night's folder that hasn't arrived counts as missing ([Trends](trends.md)) |
| `AIRWAY_PUBLIC_URL` | yes | `http://` or `https://` URL with no path, such as `https://airway.example.ts.net` | The web app's public URL. Links to the app start with it. With `pomerium`, tokens on the web app's requests must carry this URL's hostname as `aud` and `iss` |
| `AIRWAY_AUTH` | yes | `pomerium`, `tailscale`, or `none` | How requests are authenticated ([Auth](auth.md)). `none` is for local development and for running without a proxy |
| `AIRWAY_MCP_HOST` | with `pomerium` | a bare hostname | The MCP route's public hostname: tokens on `/mcp` must name it as `aud` and `iss` |
| `AIRWAY_JWKS_URL` | with `pomerium` | `http://` or `https://` URL | Where the proxy publishes its signing keys |
| `AIRWAY_LOCAL_AUTHOR_NAME` | with `none` | 1 to 80 characters | The author of every request when auth is off |
| `AIRWAY_LOCAL_AUTHOR_EMAIL` | with `none` | an email address | The local author's email |
| `AIRWAY_INGEST_WORKERS` | no, `2` | 1 to 64 | The maximum number of worker threads that check files and compute nights ([Ingest](ingest.md#ingest-workers)). Set it to the number of CPUs available to the server |
| `PORT` | no, `3000` | 1 to 65535 | The HTTP port |
| `LOG_LEVEL` | no, `info` | `fatal`, `error`, `warn`, `info`, `debug`, or `trace` | The lowest level logged |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | no | `http://` or `https://` URL; with `grpc`, also `host:port` | The OTLP collector's URL. The server sends its own traces and metrics there, and forwards the browser's telemetry to it ([Observability](observability.md)). Leave it unset to turn telemetry off |
| `OTEL_EXPORTER_OTLP_HEADERS` | no | `key=value` pairs separated by commas | Headers for every OTLP request, such as an API key |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | no, `http/protobuf` | `http/protobuf`, `http/json`, or `grpc` | The protocol for the server's own telemetry. `grpc` turns browser telemetry off |

## The CPAP's clock

The CPAP's clock has no time zone and stays on one offset all year. airway reads its timestamps with the home time zone's winter offset. For `America/New_York`, that's `-05:00`, even in July. `getWinterOffset` in `@airway/contract/clock` takes the smaller of the zone's January and July offsets, which is the offset without daylight saving time (DST) in either hemisphere. A night runs from noon to noon on this clock. `getNightStart` in the same module returns the instant that a night starts. During DST, that's 13:00 home time.

Set the machine's clock to the home zone's winter time, and leave it there across DST changes. If you move the clock to summer time, airway still reads it with the winter offset, so every later session shows up an hour late until you set the clock back. The clock drifts a few minutes a year, and airway ignores the drift. Setting the clock removes the drift from that night on.
