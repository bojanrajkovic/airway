import { test as base } from "vitest";
import { createDatabase } from "./database.ts";

export { withClient } from "./database.ts";

/**
 * Extends Vitest's `test` with a `databaseUrl` fixture, which is the admin user's URL for an empty
 * database. The fixture creates the database the first time a test in the file asks for it, and
 * the file's other tests share it. When the file finishes, the fixture drops the database and
 * closes any connections that are still open.
 */
export const test = base.extend<{ databaseUrl: string }>({
  databaseUrl: [
    async ({}, use) => {
      const database = await createDatabase();

      try {
        await use(database.url);
      } finally {
        await database.drop();
      }
    },
    { scope: "file" },
  ],
});
