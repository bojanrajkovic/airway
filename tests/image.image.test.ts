// Starts the built image the way the pod runs it, against Postgres and a synthetic CPAP data folder.
// Checks that the image starts with only its production dependencies, migrates the notes, loads
// its night worker, and serves the web build. The unit, db, and browser tests check everything
// else against the source.
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, expect } from "vitest";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";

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

/** Pairs the mounted CPAP data folder with the number of nights loaded from it. */
type Prepared = { folder: string; nights: number };

/**
 * Writes a synthetic CPAP data folder and loads its nights into derived. `loadDerived` writes the
 * image's version to derived.meta, so startup skips the rebuild. A rebuild would first wait 2
 * minutes for the new files to settle.
 * Returns the folder and the number of nights.
 */
async function prepare(databaseUrl: string): Promise<Prepared> {
  const model = syntheticNights({ seed: 1, nights: 3 })._unsafeUnwrap();
  const arrivedAt = Temporal.Now.instant();
  const { files, rows } = synthesize(model.nights, model.zone, {
    patient: Patient.Child,
    arrivedAt,
  })._unsafeUnwrap();
  const folder = await mkdtemp(join(tmpdir(), "airway-image-"));

  for (const { path, bytes } of files) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), bytes);
  }

  // The container runs as a different user, so the folder must be world-readable.
  await chmod(folder, 0o755);
  await withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });

  return { folder, nights: rows.nights.length };
}

type Started = { container: StartedTestContainer; base: string; folder: string; nights: number };

let started: Promise<Started> | undefined = undefined;

/** Starts the image once per file, against the database that the first test asks for. */
async function start(databaseUrl: string): Promise<Started> {
  const { folder, nights } = await prepare(databaseUrl);
  const port = await freePort();
  const container = await new ReadOnlyContainer(image)
    // Runs as the image's own user, like the pod.
    .withUser("65532:65532")
    // Host networking lets the container reach the test's Postgres on 127.0.0.1.
    .withNetworkMode("host")
    .withTmpFs({ "/tmp": "rw" })
    .withBindMounts([{ source: folder, target: "/cpap-data", mode: "ro" }])
    .withEnvironment({
      DATABASE_URL: databaseUrl,
      PORT: String(port),
      AIRWAY_PATIENT_NAME: "Sample Patient",
      AIRWAY_PATIENT_BIRTH_DATE: "2015-03-14",
      AIRWAY_TIME_ZONE: "America/Chicago",
      AIRWAY_CPAP_DATA_PATH: "/cpap-data",
      AIRWAY_PUBLIC_URL: `http://127.0.0.1:${String(port)}`,
      AIRWAY_AUTH: "none",
      AIRWAY_LOCAL_AUTHOR_NAME: "Sample Person",
      AIRWAY_LOCAL_AUTHOR_EMAIL: "sample@example.test",
    })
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

test("returns 200 from /readyz once it migrates the notes and loads its night worker", async ({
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
  expect(counts?.migrations).toHaveLength(1);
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
