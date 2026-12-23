import type { DbModule } from "../db/module.ts";
import { HistoryStore } from "./history-store.ts";

/** Builds the query history store, which writes through the write pool. */
export class HistoryModule {
  readonly history: HistoryStore;

  constructor(db: DbModule) {
    this.history = new HistoryStore(db.write.db);
  }
}
