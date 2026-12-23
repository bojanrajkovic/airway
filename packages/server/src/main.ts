import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseConfig } from "./config.ts";
import { startPiscina } from "./ingest/workers/threads.ts";
import { runRebuild, Server, type Paths } from "./runtime/bootstrap.ts";
import { parseCommand, USAGE } from "./runtime/command.ts";
import { CoreModule } from "./runtime/core.ts";

// Reads the command before the config, so an unknown command exits 2 even without the pod's env.
const command = parseCommand(process.argv.slice(2));

if (command.kind === "unknown_command") {
  process.stderr.write(`airway: unknown command ${command.name}\n${USAGE}\n`);
  process.exit(2);
}

const loaded = parseConfig(process.env);

if (loaded.kind === "invalid") {
  process.stderr.write(
    `airway: invalid configuration\n${loaded.problems.map((p) => `  ${p}\n`).join("")}`,
  );
  process.exit(1);
}

const { config } = loaded;
const resolvePath = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const builtWebRoot = resolvePath("./public/");
const paths: Paths = {
  ingestWorker: resolvePath("./ingest-worker.js"),
  migrationsFolder: resolvePath("./migrations/"),
  webRoot: existsSync(builtWebRoot) ? builtWebRoot : undefined,
};

if (command.kind === "rebuild") {
  process.exitCode = await runRebuild(config, paths, command.args);
} else {
  const core = new CoreModule(config);
  const { logger } = core;
  const server = new Server(core, () => startPiscina(core, paths.ingestWorker), paths);

  server.start();

  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    logger.info({ signal }, "shutting down");

    try {
      await server[Symbol.asyncDispose]();
    } catch (error) {
      logger.error({ err: error }, "shutdown failed");
      process.exitCode = 1;
    }
  }

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, (received) => {
      shutdown(received).catch(() => {
        process.exitCode = 1;
      });
    });
  }
}
