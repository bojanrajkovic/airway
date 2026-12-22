// Reports each pool's connection metrics. A view in instrument.ts drops the pg instrumentation's
// connection metrics, because its counts are wrong when a process has more than one pool.
import { metrics, type BatchObservableCallback } from "@opentelemetry/api";
import type pg from "pg";
import {
  ATTR_DB_CLIENT_CONNECTION_POOL_NAME,
  ATTR_DB_CLIENT_CONNECTION_STATE,
} from "../attributes.ts";

/**
 * Reports connection metrics for each pool, and returns a function that stops reporting them. A pool's
 * name in the metrics is its key in `pools`. The callback reads the pools each time the SDK collects
 * metrics. The metrics are:
 *
 * - `db.client.connection.count`: the pool's connections, by state. `used` includes connections that
 *   are still opening, because pg counts them toward `max`. When the pool is full, `idle` plus `used`
 *   equals `max`.
 * - `db.client.connection.pending_requests`: the callers that wait for a connection.
 * - `db.client.connection.max`: the most connections that the pool can open.
 */
export function reportPools(pools: Record<string, pg.Pool>): () => void {
  const meter = metrics.getMeter("airway/db");
  const unit = "{connection}";
  const count = meter.createObservableUpDownCounter("db.client.connection.count", {
    description:
      "The number of connections that are currently in state described by the state attribute.",
    unit,
  });
  const pending = meter.createObservableUpDownCounter("db.client.connection.pending_requests", {
    description: "The number of current pending requests for an open connection.",
    unit,
  });
  const max = meter.createObservableUpDownCounter("db.client.connection.max", {
    description: "The maximum number of open connections allowed.",
    unit,
  });
  const instruments = [count, pending, max];

  const observe: BatchObservableCallback = (result) => {
    for (const [name, pool] of Object.entries(pools)) {
      const attributes = { [ATTR_DB_CLIENT_CONNECTION_POOL_NAME]: name };
      const { idleCount, totalCount, waitingCount } = pool;

      result.observe(count, idleCount, {
        ...attributes,
        [ATTR_DB_CLIENT_CONNECTION_STATE]: "idle",
      });
      result.observe(count, totalCount - idleCount, {
        ...attributes,
        [ATTR_DB_CLIENT_CONNECTION_STATE]: "used",
      });
      result.observe(pending, waitingCount, attributes);
      result.observe(max, pool.options.max, attributes);
    }
  };

  meter.addBatchObservableCallback(observe, instruments);

  return () => {
    meter.removeBatchObservableCallback(observe, instruments);
  };
}
