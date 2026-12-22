import type { DbModule } from "../db/module.ts";
import type { CoreModule } from "../runtime/core.ts";
import { HistoryStore } from "./history-store.ts";

/** Builds the query history store, which writes through the write pool. */
export class HistoryModule {
  readonly history: HistoryStore;

  constructor({ logger }: Pick<CoreModule, "logger">, db: Pick<DbModule, "write">) {
    this.history = new HistoryStore(db.write.db, logger);
  }
}
