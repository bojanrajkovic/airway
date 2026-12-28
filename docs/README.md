# airway docs

The docs have one page per area, and each page describes how that area works now.

## Working on airway

- [Development](development.md): setup, scripts, the workspace layout, dependencies, lint, and pull requests
- [Testing](testing.md): the test projects, where tests go, and how to run and write each kind of test
- [Synthetic data](synthetic-data.md): the generated SD-card data that tests and screenshots use
- [Release](release.md): the release PR and publishing the image

## Running airway

- [Configuration](configuration.md): every environment variable the server reads
- [Operations](operations.md): deploying, the rebuild command, and runbooks
- [Observability](observability.md): traces, logs, and metrics, and what's never recorded
- [Auth](auth.md): how requests are signed and checked

## Inside airway

- [Server](server.md): startup and shutdown, readiness, the database pools, and the API
- [Data model](data-model.md): datasets, columns, units, and the derived tables
- [Scoring](scoring.md): how airway's numbers are computed and labeled, and `derived_version`
- [Ingest](ingest.md): reading the CPAP data folder into the derived tables
- [Query](query.md): the query spec, running SQL read-only, short links, and query history
- [Notes](notes.md): notes, findings, and migrations
- [MCP](mcp.md): the MCP server and its tools

## The web app

- [Web](web.md): routes, the API client, layout, time display, styling, and components
- [Charts](charts.md): the shared chart component
- [Trends](trends.md): the trends page and how nights combine
- [Explorer](explorer.md): the explorer, its results, and its links
- [Waveforms](waveforms.md): the waveform viewer and how it loads a night
