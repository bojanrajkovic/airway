import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import { runRebuild, Server, type Paths } from "./runtime/bootstrap.ts";
import { parseCommand, USAGE } from "./runtime/command.ts";

// Reads the command before the config, so an unknown command exits 2 even without the pod's env.
const command = parseCommand(process.argv.slice(2));

if (command.isErr()) {
  process.stderr.write(`airway: unknown command ${command.error.name}\n${USAGE}\n`);
  process.exit(2);
}

const result = loadConfig();

if (result.isErr()) {
  process.stderr.write(
    `airway: invalid configuration\n${result.error.map((p) => `  ${p}\n`).join("")}`,
  );
  process.exit(1);
}

const config = result.value;
const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const builtWebRoot = here("./public/");
const paths: Paths = {
  nightWorker: here("./night-worker.js"),
  migrationsFolder: here("./migrations/"),
  webRoot: existsSync(builtWebRoot) ? builtWebRoot : undefined,
};

if (command.value.kind === "rebuild") {
  process.exitCode = await runRebuild(config, paths, command.value.args);
} else {
  const server = Server.fromConfig(config, paths);
  const { logger } = server.core;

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
