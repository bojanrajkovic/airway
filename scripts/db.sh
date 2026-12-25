#!/bin/sh
# Starts or stops Postgres for the database tests, with Podman or Docker. `up` returns once
# Postgres accepts connections. CI's service container in .github/workflows/ci.yml uses the same
# image digest and also turns fsync off.
set -eu
IMAGE=docker.io/library/postgres:19@sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8
runtime=$(command -v podman || command -v docker || true)
if [ -z "$runtime" ]; then
  echo "scripts/db.sh needs Podman or Docker." >&2
  exit 1
fi

case "${1:-}" in
  up)
    "$runtime" run --detach --rm --name airway-postgres --publish 127.0.0.1:54318:5432 \
      --env POSTGRES_PASSWORD=airway --env POSTGRES_INITDB_ARGS="-c fsync=off" "$IMAGE" >/dev/null
    # The check uses TCP. While the image initializes, it runs a temporary server that listens only
    # on a local socket, so a socket check would report ready too early.
    for _ in $(seq 60); do
      if "$runtime" exec airway-postgres pg_isready --host 127.0.0.1 --quiet; then
        exit 0
      fi
      sleep 0.5
    done
    echo "Postgres didn't accept connections within 30 seconds; see: $runtime logs airway-postgres" >&2
    exit 1
    ;;
  down)
    "$runtime" stop airway-postgres >/dev/null
    ;;
  *)
    echo "Usage: scripts/db.sh up|down" >&2
    exit 2
    ;;
esac
