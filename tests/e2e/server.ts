import type { SyntheticOptions } from "@airway/synthetic/model";

// The config loads before global setup starts the server, so the port is chosen up front.
// AIRWAY_E2E_PORT overrides the default.
export const PORT = Number(process.env["AIRWAY_E2E_PORT"] ?? 3900);

export const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

/** The name of the environment variable that global setup sets to the test collector's URL. */
export const COLLECTOR_URL_VARIABLE = "AIRWAY_E2E_COLLECTOR_URL";

/** The name of the environment variable that global setup sets to the database's URL for the tests. */
export const DATABASE_URL_VARIABLE = "AIRWAY_E2E_DATABASE_URL";

const BASE_NIGHTS = 10;

/**
 * Returns yesterday in the server's home zone. `summary.night` reads this night, so the Last
 * night card shows it.
 */
export function lastNight(): Temporal.PlainDate {
  return Temporal.Now.plainDateISO("America/Chicago").subtract({ days: 1 });
}

/**
 * Returns the options for generating the synthetic CPAP data folder that the server reads. The 10
 * base nights end on `lastNight()`, and every edge-case night has a later date.
 */
export function syntheticOptions(): SyntheticOptions {
  return {
    seed: 1,
    nights: BASE_NIGHTS,
    cases: "all",
    start: lastNight().subtract({ days: BASE_NIGHTS - 1 }),
  };
}
