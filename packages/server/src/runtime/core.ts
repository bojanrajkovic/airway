import type { Config } from "../config.ts";
import { CpapFolder } from "../cpap-folder.ts";
import { createLogger, type Logger } from "../logger.ts";

/**
 * Creates the root logger and the `CpapFolder` from the config, and provides the clock. The server,
 * the rebuild command, and each night worker build their own `CoreModule` and pass its members to
 * the classes that they build. Night workers don't use `clock`.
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
