# airway

airway is a self-hosted app for the data that a ResMed CPAP machine, such as the AirSense 10, writes to its SD card. It imports the card's EDF files into Postgres and serves:

- a phone-first trends page with nightly, weekly, and monthly numbers
- an explorer that lets you slice the data any way you like and share a link to any query
- a waveform viewer that draws a night's breathing signals and events
- notes that you attach to nights
- an MCP server, so AI agents can query the same data and hand you links to what they found

One instance serves one patient.

## Running

airway runs as one container from the published image. It needs Postgres and the CPAP data folder, mounted read-only. [docs/operations.md](docs/operations.md) has the deploy checklist, and [docs/configuration.md](docs/configuration.md) lists every setting.

## How data flows

```mermaid
flowchart LR
  card[CPAP SD card] -->|copied to a folder| data[(CPAP data folder, read-only)]
  data --> ingest[Ingest: reads new nights' EDF files]
  ingest --> pg[(Postgres: derived tables and notes)]
  pg --> server[airway server]
  server --> web[Web app: trends and explorer]
  server --> mcp[MCP server]
  browser[Browser or phone] --> proxy[Identity proxy, such as Pomerium]
  agent[AI agent] --> proxy
  proxy --> web
  proxy --> mcp
```

## Developing

[docs/development.md](docs/development.md) covers setup. [docs/README.md](docs/README.md) lists the rest of the docs, which have one page per area.

## License

[MIT](LICENSE)
