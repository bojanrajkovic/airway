# Operations

This page covers deploying and running airway, the rebuild command, and runbooks.

## Deploy checklist

airway runs as one container from the published image, which is built for `linux/amd64` and `linux/arm64`. Before you deploy airway, set up:

- **Postgres 19**, and a `DATABASE_URL` for a user that can create schemas. airway creates the `notes`, `drizzle`, `card`, and `derived` schemas itself. Back up `notes` and `card`, because airway can't rebuild either one. Connect airway to Postgres directly, not through a connection pooler ([Connection poolers](query.md#connection-poolers)).
- **A standby**, if you want one to answer queries. Set `DATABASE_READ_URL` to its URL. A standby that lags behind the primary can briefly return data from before the latest import. Until the standby has the `derived` tables, `/readyz` returns 503 with [`derived_unreadable`](#fix-unreadable-derived-tables).
- **An auth proxy**, such as Pomerium, that passes a signed JWT whose `aud` and `iss` are the public hostname of each route ([Auth](auth.md)). Instead of a JWT proxy, you can [run behind `tailscale serve`](#run-behind-tailscale-serve). Without a proxy, set `AIRWAY_AUTH=none`, and every request acts as the local author.
- **The CPAP data folder**, mounted read-only at the path in `AIRWAY_CPAP_DATA_PATH`.
- **Every required environment variable** in [Configuration](configuration.md). If a setting is missing or malformed, the server logs each problem and exits before it listens.

The container runs as UID 65532. It supports a read-only root filesystem if `/tmp` is writable.

Point the probes at these endpoints:

- **Liveness:** `GET /healthz`. It returns 200 once the listener starts.
- **Readiness:** `GET /readyz`. It returns 503 until the notes migrations finish, the ingest worker loads, and queries can read `derived` on the server that runs them. The response lists the checks that haven't passed ([Server](server.md#readiness)).

On its first start against an empty database, the server rebuilds `derived` from the whole CPAP data folder, so `/readyz` can take minutes to return 200.

## Run behind `tailscale serve`

Set `AIRWAY_AUTH=tailscale`, and point Serve at airway's port. Set `AIRWAY_PUBLIC_URL` to the URL that Serve publishes. [Auth](auth.md#tailscale) lists the requests that this mode refuses.

airway trusts the identity headers from any connection, so only Serve may reach its port. It also accepts any login, so everyone who can reach the Serve URL can read the data and write notes. Use tailnet [access rules](https://tailscale.com/kb/1393/access-control) to limit who can reach the URL. airway listens on every interface, so restrict the port with your container runtime or network. For example, when Serve runs on the container's host, publish the port on loopback only:

```sh
podman run -p 127.0.0.1:3000:3000 ... # plus airway's other settings and its image
tailscale serve --bg 3000
```

Every process on that host can still reach the port and act as any person, so run airway this way only on a host where you trust every process. A firewall or a network policy can also restrict the port. Don't use Funnel, because its requests arrive without identity headers.

## Rebuild by hand

Run the rebuild command in the pod when `/readyz` reports `derived_blocked`, or whenever you want a fresh `derived`:

```sh
kubectl exec deploy/airway -- /nodejs/bin/node /app/dist/main.js rebuild | pino-pretty
```

The distroless image has no shell, and `node` isn't on its `PATH`, so the command names the binary by its full path.

The write-ahead log (WAL) that a rebuild writes is larger than the `derived` tables. Before you run a rebuild, make sure that the database's disk, the standbys, and the WAL archive have room for that much WAL.

The command [rebuilds `derived`](ingest.md#rebuild) and logs JSON, which `pino-pretty` formats for reading. It exits with one of the codes below. To check the code in a script, leave out the pipe, because the shell returns `pino-pretty`'s exit code for the whole pipeline.

| Code | Meaning | What it logs |
|---|---|---|
| 0 | The new tables are in use | "rebuild counts", with the new tables' counts and the number of nights that failed to import (`failedNights`). The next poll retries those nights. If the count query fails, the command logs "rebuild succeeded, but counting the tables failed" instead |
| 1 | The rebuild failed | "rebuild failed", with the error |
| 1 | A setting is missing or malformed | Each problem with the settings, as plain text |
| 2 | The command line has a flag other than `--allow-dropped-nights` | "invalid arguments", with the usage line |

The counts are plain totals, so they're safe to share even when they come from real data.

Like a startup rebuild, the command sends a `Rebuilder.run` trace, because every `node` process in the container loads the telemetry preload ([Observability](observability.md#telemetry-startup)).

When the command fails with `lock_unavailable`, another import held the advisory lock for more than 5 minutes. A poll finishes sooner than that, but a startup rebuild can take longer. Run the command again when the startup rebuild finishes.

When it fails with `str_not_ready`, STR.edf changed in the last 2 minutes, so it might be half-written. The machine rewrites it around noon, for example. Wait 2 minutes, then run the command again.

When it fails with `nights_dropped`, `derived` holds nights that a rebuild can't import again, so the rebuild would delete the data from their detail files. The log line includes the count. Each of those nights is missing at least one of these:

- **A complete file in its DATALOG folder.** Put the folder or its files back in the CPAP data folder.
- **A used STR.edf day.** STR.edf restarted its history, and airway hadn't [saved the earlier days](ingest.md#saved-days). Restore the `card` schema from a backup. If you have the old STR.edf, you can instead put it in the CPAP data folder until one import finishes, and then put the current file back.

If you can't restore the files or the days, run the command again with `--allow-dropped-nights`. The server's startup loop retries every 2 minutes, so `/readyz` returns 200 within 2 minutes of the swap, without a restart.

When the command fails with `rebuild_stopped`, the rebuild couldn't get a database connection, or it lost the connection that holds the advisory lock. Queries keep reading the old tables. In the log line, `lockLost` says which one happened, and `nightsLeft` counts the nights that the rebuild didn't get to. Check that the database is up and accepts new connections, then run the command again.

## Delete saved STR.edf days

If another machine's STR.edf was in the CPAP data folder, its days stay saved after you remove the file. Put the correct STR.edf back, delete the other machine's rows from `card.str_days`, and [rebuild](#rebuild-by-hand).

## Fix unreadable derived tables

`/readyz` reports `derived_unreadable` when the server that runs the queries responds but this image's queries can't read its `derived` tables. Three things cause it:

- **The standby hasn't replayed the latest rebuild.** `/readyz` stops reporting `derived_unreadable` when the standby catches up.
- **The standby's tables are unlogged.** A standby can't read unlogged tables, so queries fail with "cannot access temporary or unlogged relations during recovery". [Run the rebuild command](#rebuild-by-hand), which creates logged tables.
- **Another image rebuilt `derived` with a different schema while this pod was running.** A rolling update replaces the pod. If you stopped the update and want to keep this pod's image, restart the pod. It rebuilds `derived` when it starts.

## Recover from a rollback

`/readyz` reports `unknown_migration` when a newer image migrated the notes and the pod now runs an older image. The older image's queries may not match the newer schema, so `/readyz` keeps returning 503. Deploy the newer image again, or restore the `notes` schema from a backup taken before the migration.
