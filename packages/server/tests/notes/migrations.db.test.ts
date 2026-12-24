import { fileURLToPath } from "node:url";
import { test, withClient } from "@airway/testing/postgres";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect } from "vitest";

const [initial, noteVersions] = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
});

test("the note-versions migration sets `updated_by_channel` to web on edited notes and leaves it null on the others", async ({
  databaseUrl,
}) => {
  await withClient(databaseUrl, async (client) => {
    for (const statement of initial?.sql ?? []) {
      await client.query(statement);
    }

    await client.query(`
      insert into notes.notes
        (first_night, category, body, author_email, author_name, author_channel,
          updated_at, updated_by_email, updated_by_name)
      values
        ('2030-01-10', 'finding', 'Edited.', 'a@example.test', 'Alex', 'mcp',
          now(), 's@example.test', 'Sam'),
        ('2030-01-11', 'other', 'Not edited.', 'a@example.test', 'Alex', 'mcp', null, null, null);
      insert into notes.short_links (code, kind, spec) values ('0123456789', 'spec', '{}');
      insert into notes.findings (note_id, short_code) select id, '0123456789' from notes.notes
        where category = 'finding'`);

    // Drizzle applies a migration in one transaction.
    await client.query("begin");
    for (const statement of noteVersions?.sql ?? []) {
      await client.query(statement);
    }

    await client.query("commit");

    const { rows } = await client.query(
      "select body, updated_by_channel from notes.notes order by id",
    );
    expect(rows).toEqual([
      { body: "Edited.", updated_by_channel: "web" },
      { body: "Not edited.", updated_by_channel: null },
    ]);
  });
});
