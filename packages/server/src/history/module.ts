import type { Pools } from "../db/pools.ts";
import type { CoreModule } from "../runtime/core.ts";
import { HistoryStore } from "./history-store.ts";

/** Builds the query history store, which writes through the write pool. */
export class HistoryModule {
  readonly history: HistoryStore;

  constructor({ logger }: Pick<CoreModule, "logger">, pools: Pick<Pools, "write">) {
    this.history = new HistoryStore(pools.write.db, logger);
  }
}
