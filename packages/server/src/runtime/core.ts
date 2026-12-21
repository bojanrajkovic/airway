import type { Config } from "../config.ts";
import { CpapFolder } from "../cpap-folder.ts";
import { createLogger, type Logger } from "../logger.ts";

/**
 * Creates the root logger and the `CpapFolder` from the config, and provides the clock. The server,
 * the rebuild command, and each worker thread in the night pool build their own `CoreModule` and
 * pass its members to the classes that they build. Worker threads leave `clock` unused.
 */
export class CoreModule {
  readonly logger: Logger;
  readonly folder: CpapFolder;

  constructor(readonly config: Config) {
    this.logger = createLogger(config.logLevel);
    this.folder = new CpapFolder(config.cpapDataPath);
  }

  readonly clock = (): Temporal.Instant => Temporal.Now.instant();
}
