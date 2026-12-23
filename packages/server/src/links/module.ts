import type { DbModule } from "../db/module.ts";
import type { CoreModule } from "../runtime/core.ts";
import { LinkStore } from "./link-store.ts";

/** Builds the short-link store, which writes through the write pool. */
export class LinksModule {
  readonly links: LinkStore;

  constructor({ config }: CoreModule, db: DbModule) {
    this.links = new LinkStore(db.write.db, config.publicUrl);
  }
}
