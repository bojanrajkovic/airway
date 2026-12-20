import type { Config } from "../config.ts";
import { createLogger, type Logger } from "../logger.ts";

/**
 * Creates the root logger from the config and provides the clock. The server and the rebuild
 * command each build one `CoreModule` and pass its `config`, `logger`, and `clock` to the other
 * modules.
 */
export class CoreModule {
  readonly logger: Logger;

  constructor(readonly config: Config) {
    this.logger = createLogger(config.logLevel);
  }

  /** Returns the current time. */
  readonly clock = (): Temporal.Instant => Temporal.Now.instant();
}
