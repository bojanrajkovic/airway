import type { DbModule } from "../db/module.ts";
import { HistoryStore } from "./history-store.ts";

/** Builds the query history store, which writes through the write pool. */
export class HistoryModule {
  readonly history: HistoryStore;

  constructor(db: Pick<DbModule, "write">) {
    this.history = new HistoryStore(db.write.db);
  }
}
