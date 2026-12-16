import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadDerived } from "@airway/synthetic/load";
import { type SyntheticOptions, syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { withClient } from "@airway/testing/database";

/** Pairs a CPAP data folder with the number of nights loaded from it. */
export type Prepared = { folder: string; nights: number };

/**
 * Writes a synthetic CPAP data folder for a child and loads its nights into derived.
 * `loadDerived` writes the server's version to derived.meta, so startup skips the rebuild. A
 * rebuild would first wait 2 minutes for the new files to settle.
 * Returns the folder and the number of nights.
 */
export async function prepareCpapData(
  databaseUrl: string,
  options: SyntheticOptions,
): Promise<Prepared> {
  const model = syntheticNights(options)._unsafeUnwrap();
  const arrivedAt = Temporal.Now.instant();
  const { files, rows } = synthesize(model.nights, model.zone, {
    patient: Patient.Child,
    arrivedAt,
  })._unsafeUnwrap();
  const folder = await mkdtemp(join(tmpdir(), "airway-cpap-"));

  for (const { path, bytes } of files) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), bytes);
  }

  // The image's container runs as a different user, so the folder must be world-readable.
  await chmod(folder, 0o755);
  await withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });

  return { folder, nights: rows.nights.length };
}

/** The name of the local author that a test server uses in place of sign-in. */
export const LOCAL_AUTHOR_NAME = "Sample Person";

/** Resolves to the settings that differ between the servers that the tests start. */
export type ServerOptions = { databaseUrl: string; port: number; cpapDataPath: string };

/**
 * Returns the environment variables that configure a test server. The server has a sample child
 * patient and the America/Chicago home zone, and it uses a sample local author in place of
 * sign-in.
 */
export function serverSettings({
  databaseUrl,
  port,
  cpapDataPath,
}: ServerOptions): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    PORT: String(port),
    AIRWAY_PATIENT_NAME: "Sample Patient",
    AIRWAY_PATIENT_BIRTH_DATE: "2015-03-14",
    AIRWAY_TIME_ZONE: "America/Chicago",
    AIRWAY_CPAP_DATA_PATH: cpapDataPath,
    AIRWAY_PUBLIC_URL: `http://127.0.0.1:${String(port)}`,
    AIRWAY_AUTH: "none",
    AIRWAY_LOCAL_AUTHOR_NAME: LOCAL_AUTHOR_NAME,
    AIRWAY_LOCAL_AUTHOR_EMAIL: "sample@example.test",
  };
}
