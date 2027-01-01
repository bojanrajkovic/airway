import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, open, rm } from "node:fs/promises";
import { createDatabase } from "@airway/testing/database";
import { prepareCpapData, serverSettings } from "../support/cpap-data.ts";
import { startCollector } from "./collector.ts";
import {
  BASE_URL,
  COLLECTOR_URL_VARIABLE,
  DATABASE_URL_VARIABLE,
  PORT,
  syntheticOptions,
} from "./server.ts";

const READY_TIMEOUT_MS = 60_000;
const LOG = "test-results/server.log";

/** Polls /readyz until it returns 200. Throws when the server exits or `READY_TIMEOUT_MS` passes. */
async function waitUntilReady(server: ChildProcess): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`The server exited with code ${String(server.exitCode)}. See ${LOG}.`);
    }

    const status = await fetch(`${BASE_URL}/readyz`).then(
      (response) => response.status,
      () => 0,
    );
    if (status === 200) {
      return;
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
  }

  throw new Error(
    `The server wasn't ready after ${String(READY_TIMEOUT_MS / 1000)} s. See ${LOG}.`,
  );
}

/**
 * Creates an empty database, writes a synthetic CPAP data folder from `syntheticOptions()`, loads
 * the folder's nights into derived, and starts the built server on them. The server sends its
 * telemetry to a test collector. Returns the function that Playwright calls after the last test.
 * That function stops the server and the collector, drops the database, and deletes the folder.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const database = await createDatabase();
  const { folder } = await prepareCpapData(database.url, syntheticOptions());
  // Playwright starts the test process after this function returns, and the test process inherits
  // this process's environment.
  process.env[DATABASE_URL_VARIABLE] = database.url;

  await mkdir("test-results", { recursive: true });
  const log = await open(LOG, "w");
  const collector = await startCollector();
  process.env[COLLECTOR_URL_VARIABLE] = collector.url;
  const server = spawn(
    process.execPath,
    ["--import=./packages/server/dist/instrument.js", "packages/server/dist/main.js"],
    {
      env: {
        ...process.env,
        ...serverSettings({ databaseUrl: database.url, port: PORT, cpapDataPath: folder }),
        OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
        // The test collector accepts only JSON.
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
        OTEL_BSP_SCHEDULE_DELAY: "100",
      },
      stdio: ["ignore", log.fd, log.fd],
    },
  );

  const teardown = async (): Promise<void> => {
    if (server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill("SIGTERM");
      await exited;
    }

    await collector[Symbol.asyncDispose]();
    await log.close();
    await database.drop();
    await rm(folder, { recursive: true, force: true });
  };

  try {
    await waitUntilReady(server);
  } catch (error) {
    await teardown();

    throw error;
  }

  return teardown;
}
