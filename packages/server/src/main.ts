import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { createApp } from "./http/app.ts";
import { runRebuildCommand } from "./ingest/rebuild-command.ts";
import { createLogger, type Logger } from "./logger.ts";
import { parseCommand, USAGE } from "./runtime/command.ts";
import { createAppContext, type OwnedContext } from "./runtime/context.ts";
import { startServer } from "./runtime/startup.ts";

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
const logger = createLogger(config.logLevel);
const owned = (): OwnedContext =>
  createAppContext(config, logger, {
    nightWorker: fileURLToPath(new URL("./night-worker.js", import.meta.url)),
  });

if (command.value.kind === "rebuild") {
  await runRebuild(owned(), command.value.args);
} else {
  runServer(owned(), logger);
}

async function runRebuild({ ctx, resources }: OwnedContext, args: string[]): Promise<void> {
  process.exitCode = await runRebuildCommand(ctx, args);
  await resources.disposeAsync();
}

function runServer({ ctx, resources }: OwnedContext, log: Logger): void {
  if (config.auth.mode === "none") {
    log.warn("authentication is off, so every request acts as the configured local author");
  }

  const builtWebRoot = fileURLToPath(new URL("./public/", import.meta.url));
  const webRoot = existsSync(builtWebRoot) ? builtWebRoot : undefined;

  if (webRoot === undefined) {
    log.info("no web build next to the server; serving the API only");
  }

  // startServer runs the migrations and ingest in the background, so the listener responds to /healthz
  // while they run. The stack disposes in reverse order: the startup work, then the listener, then
  // the context's pools.
  const startup = startServer(ctx, {
    migrationsFolder: fileURLToPath(new URL("./migrations/", import.meta.url)),
  });
  const server = serve(
    {
      fetch: createApp(ctx, { webRoot, readiness: startup.readiness }).fetch,
      port: config.port,
    },
    ({ port }) => {
      log.info({ port }, "listening");
    },
  );
  resources.defer(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) {
          resolve();
        } else {
          reject(error);
        }
      });
    });
  });
  resources.use(startup);
  // warmUp logs its own failure, and /readyz reports it.
  void ctx.nightPool.warmUp();

  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    log.info({ signal }, "shutting down");

    try {
      await resources.disposeAsync();
    } catch (error) {
      log.error({ err: error }, "shutdown failed");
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
