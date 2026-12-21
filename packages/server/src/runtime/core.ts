import type { Config } from "../config.ts";
import { createLogger, type Logger } from "../logger.ts";

/**
 * Creates the root logger from the config and provides the clock. The server, the rebuild
 * command, and each worker thread in the night pool build their own `CoreModule`. The server and
 * the rebuild command pass its `config`, `logger`, and `clock` to the classes that they build. A
 * worker thread passes only `config` and `logger`.
 */
export class CoreModule {
  readonly logger: Logger;

  constructor(readonly config: Config) {
    this.logger = createLogger(config.logLevel);
  }

  readonly clock = (): Temporal.Instant => Temporal.Now.instant();
}
