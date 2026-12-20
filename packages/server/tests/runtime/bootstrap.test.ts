import net from "node:net";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { LogLevel } from "../../src/config.ts";
import { runRebuild, Server, type Paths } from "../../src/runtime/bootstrap.ts";
import { testContext } from "../support/context.ts";

// The fatal level silences the logger that the modules create.
const config = { ...testContext().config, logLevel: LogLevel.Fatal };
const paths: Paths = {
  nightWorker: "/no-worker.js",
  migrationsFolder: "/no-migrations",
  webRoot: undefined,
};

describe("Server", () => {
  it("builds its modules without opening a connection, starting a timer, or binding a port", async () => {
    vi.useFakeTimers();
    const listen = vi.spyOn(net.Server.prototype, "listen");
    onTestFinished(() => {
      vi.useRealTimers();
      listen.mockRestore();
    });

    const server = new Server(config, paths);
    const { write, api, agent } = server.db.pools;

    expect(vi.getTimerCount()).toBe(0);
    expect(listen).not.toHaveBeenCalled();
    expect([write.pool.totalCount, api.totalCount, agent.totalCount]).toEqual([0, 0, 0]);

    await server[Symbol.asyncDispose]();
  });
});

describe("runRebuild", () => {
  it("returns exit code 2 for a flag it doesn't know", async () => {
    expect(await runRebuild(config, paths, ["--bogus"])).toBe(2);
  });
});
