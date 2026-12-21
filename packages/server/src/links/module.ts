import type { Pools } from "../db/pools.ts";
import type { CoreModule } from "../runtime/core.ts";
import { LinkStore } from "./link-store.ts";

/** Builds the short-link store, which writes through the write pool. */
export class LinksModule {
  readonly links: LinkStore;

  constructor(
    { config, logger }: Pick<CoreModule, "config" | "logger">,
    pools: Pick<Pools, "write">,
  ) {
    this.links = new LinkStore(pools.write.db, config.publicUrl, logger);
  }
}
