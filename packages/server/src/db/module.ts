import type { CoreModule } from "../runtime/core.ts";
import { NotesMigrator } from "./migrate.ts";
import { createPools, type Pools } from "./pools.ts";

/**
 * Builds the database pools and the notes migrator. A pool connects on its first query. The
 * migrator runs only after a caller calls its `start()`, and the rebuild command never calls
 * `start()`. Disposing the module closes the pools.
 */
export class DbModule implements AsyncDisposable {
  readonly pools: Pools;
  readonly migrator: NotesMigrator;

  constructor(
    core: Pick<CoreModule, "config" | "logger">,
    { migrationsFolder }: { migrationsFolder: string },
  ) {
    this.pools = createPools(core.config, core.logger);
    this.migrator = new NotesMigrator(this.pools.write.pool, migrationsFolder, core.logger);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.pools[Symbol.asyncDispose]();
  }
}
