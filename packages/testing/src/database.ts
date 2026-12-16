import { randomUUID } from "node:crypto";
import pg from "pg";

// `pnpm db:up` starts Postgres at this URL. CI sets AIRWAY_TEST_POSTGRES_URL to its Postgres
// service container.
const ADMIN_URL =
  process.env["AIRWAY_TEST_POSTGRES_URL"] ?? "postgres://postgres:airway@127.0.0.1:54318/postgres";

/** Runs `sql` as the admin user, in the `postgres` database. */
async function runAsAdmin(sql: string): Promise<void> {
  // The connection times out before Vitest's 5-second test timeout, so a test that can't reach the
  // host fails with the message below.
  const client = new pg.Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 3_000 });

  try {
    await client.connect();
  } catch (error) {
    // ADMIN_URL contains a password, so the message includes only the host.
    throw new Error(
      `Couldn't connect to Postgres at ${new URL(ADMIN_URL).host}. If it isn't running, start it with \`pnpm db:up\`, or set AIRWAY_TEST_POSTGRES_URL.`,
      { cause: error },
    );
  }

  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/**
 * Resolves to an empty database. `url` connects to it as the admin user. `drop` closes any
 * connections that are still open, then removes the database.
 */
export type TestDatabase = { url: string; drop: () => Promise<void> };

/** Creates an empty database with a random name on the test Postgres. */
export async function createDatabase(): Promise<TestDatabase> {
  // This function generates the name, so it's safe to put in the statement directly.
  const name = `airway_test_${randomUUID().replaceAll("-", "")}`;
  await runAsAdmin(`create database ${name}`);

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;

  return {
    url: url.toString(),
    drop: async () => {
      await runAsAdmin(`drop database ${name} with (force)`);
    },
  };
}

/** Runs `run` with a connected client, and closes it whether `run` returns or throws. */
export async function withClient<T>(
  url: string,
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client(url);
  await client.connect();

  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * Empties the notes, short links, and query history tables in the database at `url`. The
 * `truncate` statement cascades to the tables that reference them, such as findings.
 */
export async function emptyNotes(url: string): Promise<void> {
  await withClient(url, async (client) => {
    await client.query("truncate notes.query_history, notes.short_links, notes.notes cascade");
  });
}
