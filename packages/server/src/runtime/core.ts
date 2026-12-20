import type { Config } from "../config.ts";
import { createLogger, type Logger } from "../logger.ts";

/**
 * Creates the root logger from the config and provides the clock. The server, the rebuild
 * command, and each night pool worker thread build their own `CoreModule` and pass its `config`,
 * `logger`, and `clock` to the classes they build.
 */
export class CoreModule {
  readonly logger: Logger;

  constructor(readonly config: Config) {
    this.logger = createLogger(config.logLevel);
  }

  readonly clock = (): Temporal.Instant => Temporal.Now.instant();
}
