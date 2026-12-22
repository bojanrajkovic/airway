import type { DbModule } from "../db/module.ts";
import type { CoreModule } from "../runtime/core.ts";
import { NotesService } from "./notes-service.ts";

/** Builds the notes service, which writes through the write pool. */
export class NotesModule {
  readonly notes: NotesService;

  constructor(
    { config, logger }: Pick<CoreModule, "config" | "logger">,
    db: Pick<DbModule, "write">,
  ) {
    this.notes = new NotesService(db.write.db, config.timeZone, config.publicUrl, logger);
  }
}
