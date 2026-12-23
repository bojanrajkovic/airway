import net from "node:net";
import pg from "pg";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { LogLevel } from "../../src/config.ts";
import { runRebuild, Server, type Paths } from "../../src/runtime/bootstrap.ts";
import { noThreads, testCore } from "../support/core.ts";

// The fatal level silences the logger that the modules create.
const config = { ...testCore().config, logLevel: LogLevel.Fatal };
const paths: Paths = {
  ingestWorker: "/no-worker.js",
  migrationsFolder: "/no-migrations",
  webRoot: undefined,
};

describe("Server", () => {
  it("builds its modules without opening a connection, starting a timer, or binding a port", async () => {
    vi.useFakeTimers();
    const listen = vi.spyOn(net.Server.prototype, "listen");
    const connect = vi.spyOn(pg.Client.prototype, "connect");
    onTestFinished(() => {
      vi.useRealTimers();
      listen.mockRestore();
      connect.mockRestore();
    });

    const server = new Server(testCore(), noThreads, paths);

    expect(vi.getTimerCount()).toBe(0);
    expect(listen).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();

    await server[Symbol.asyncDispose]();
  });
});

describe("runRebuild", () => {
  it("returns exit code 2 for an unknown flag", async () => {
    expect(await runRebuild(config, paths, ["--bogus"])).toBe(2);
  });
});
