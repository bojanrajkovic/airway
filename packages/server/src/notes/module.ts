import type { Pools } from "../db/pools.ts";
import type { CoreModule } from "../runtime/core.ts";
import { NotesService } from "./notes-service.ts";

/** Builds the notes service, which writes through the write pool. */
export class NotesModule {
  readonly notes: NotesService;

  constructor(
    { config, logger }: Pick<CoreModule, "config" | "logger">,
    pools: Pick<Pools, "write">,
  ) {
    this.notes = new NotesService(pools.write.db, config.timeZone, config.publicUrl, logger);
  }
}
