// Starts the built image the way the pod runs it, against Postgres and a synthetic CPAP data folder.
// Checks that the image starts with only its production dependencies, migrates the notes, loads
// its ingest worker, and serves the web build. The unit, db, and browser tests check everything
// else against the source.
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, expect } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { prepareCpapData, serverSettings } from "./support/cpap-data.ts";

const image = process.env["AIRWAY_IMAGE"] ?? "";

if (image === "") {
  throw new Error("AIRWAY_IMAGE must name the image to test, such as localhost/airway:dev");
}

/**
 * Makes the root filesystem read-only, like the pod's. testcontainers accepts this setting only
 * through `hostConfig`.
 */
class ReadOnlyContainer extends GenericContainer {
  constructor(name: string) {
    super(name);
    this.hostConfig.ReadonlyRootfs = true;
  }
}

/** Resolves to a TCP port that nothing on this host listens on. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });

  if (address === null || typeof address === "string") {
    throw new Error("the probe server has no TCP address");
  }

  return address.port;
}

type Started = { container: StartedTestContainer; base: string; folder: string; nights: number };

let started: Promise<Started> | undefined = undefined;

/** Starts the image once per file, against the database that the first test asks for. */
async function start(databaseUrl: string): Promise<Started> {
  const { folder, nights } = await prepareCpapData(databaseUrl, { seed: 1, nights: 3 });
  const port = await freePort();
  const container = await new ReadOnlyContainer(image)
    // Runs as the image's own user, like the pod.
    .withUser("65532:65532")
    // Host networking lets the container reach the test's Postgres on 127.0.0.1.
    .withNetworkMode("host")
    .withTmpFs({ "/tmp": "rw" })
    .withBindMounts([{ source: folder, target: "/cpap-data", mode: "ro" }])
    .withEnvironment(serverSettings({ databaseUrl, port, cpapDataPath: "/cpap-data" }))
    .withWaitStrategy(Wait.forLogMessage(/"msg":"listening"/v))
    .start();

  return { container, base: `http://127.0.0.1:${String(port)}`, folder, nights };
}

const startedImage = async (databaseUrl: string): Promise<Started> =>
  await (started ??= start(databaseUrl));

afterAll(async () => {
  if (started !== undefined) {
    const { container, folder } = await started;
    await container.stop();
    await rm(folder, { recursive: true, force: true });
  }
});

test("returns 200 from /readyz once it migrates the notes and loads its ingest worker", async ({
  databaseUrl,
}) => {
  const { base, nights } = await startedImage(databaseUrl);

  await expect
    .poll(async () => (await fetch(`${base}/readyz`)).status, { timeout: 60_000, interval: 500 })
    .toBe(200);

  expect(await (await fetch(`${base}/healthz`)).json()).toEqual({ status: "ok" });

  const counts = await withClient(databaseUrl, async (client) => {
    const result = await client.query<{ nights: number; migrations: string[] }>(
      `select (select count(*)::int from derived.nights) as nights,
              (select array_agg(hash) from drizzle.__drizzle_migrations) as migrations`,
    );

    return result.rows[0];
  });

  // The loaded nights are still there, which shows that startup skipped the rebuild.
  expect(counts?.nights).toBe(nights);
  expect(counts?.migrations).toHaveLength(2);
}, 120_000);

test("serves the page with its CSP and the script it loads", async ({ databaseUrl }) => {
  const { base } = await startedImage(databaseUrl);
  const page = await fetch(`${base}/`);
  const html = await page.text();
  const script = /<script[^>]+src="(?<src>[^"]+)"/v.exec(html)?.groups?.["src"];

  expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
  expect(script).toMatch(/^\/assets\//v);

  const asset = await fetch(`${base}${script ?? ""}`);

  expect(asset.status).toBe(200);
  expect(asset.headers.get("content-type")).toContain("javascript");
}, 120_000);
