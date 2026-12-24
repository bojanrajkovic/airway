import type { Note } from "@airway/contract/api/procedures";
import { Channel, type Author } from "@airway/contract/author";
import { MAX_BODY_LENGTH } from "@airway/contract/notes/values";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it, type Mock, vi } from "vitest";
import { buildServer } from "../../src/mcp/server.ts";
import type { NotesService, NoteVersionsFound } from "../../src/notes/notes-service.ts";
import { call, connect, mcpServices } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const LOADED = "2030-01-20T15:00:00.123456Z";
// The tools read only these fields and pass the others through.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const NOTE = {
  id: 12,
  firstNight: Temporal.PlainDate.from("2030-01-15"),
  body: "x".repeat(MAX_BODY_LENGTH),
  authorName: "Sam Rivera",
  updatedAt: Temporal.Instant.from("2030-01-21T15:00:00.654321Z"),
  deletedAt: null,
} as Note;

const versionsOf = (note: Note): NoteVersionsFound => ({
  kind: "found",
  versions: [{ versionId: null, savedBy: AGENT, savedAt: note.createdAt, note }],
});

type Connected = { client: Client; update: Mock<NotesService["update"]> };

async function clientWith(
  methods: Partial<Pick<NotesService, "listVersions" | "update">>,
): Promise<Connected> {
  const services = mcpServices();
  const update = vi.fn<NotesService["update"]>(
    methods.update ?? (async () => await Promise.resolve({ kind: "saved", note: NOTE })),
  );
  vi.spyOn(services.notes, "update").mockImplementation(update);
  vi.spyOn(services.notes, "listVersions").mockImplementation(
    methods.listVersions ?? (async () => await Promise.resolve(versionsOf(NOTE))),
  );
  const handler = createMcpHandler(() =>
    buildServer({ services, author: AGENT, logger: pino({ level: "silent" }) }, ""),
  );

  return { client: await connect(handler.fetch), update };
}

describe("get_note", () => {
  it("returns a body of the maximum length in full", async () => {
    const { client } = await clientWith({});

    const { text, isError } = await call(client, "get_note", { id: 12 });

    expect(isError).toBe(false);
    expect(JSON.parse(text)).toMatchObject({
      body: NOTE.body,
      updated_at: "2030-01-21T15:00:00.654321Z",
      link: "https://airway.example.test/notes/12",
    });
  });

  it("reports a deleted note as not found", async () => {
    const deleted = { ...NOTE, deletedAt: Temporal.Instant.from("2030-01-22T15:00:00Z") };
    const { client } = await clientWith({
      listVersions: async () => await Promise.resolve(versionsOf(deleted)),
    });

    for (const tool of ["get_note", "list_note_versions"]) {
      expect(await call(client, tool, { id: 12 })).toEqual({
        text: "No note has that id. Call list_notes to find the note's id.",
        isError: true,
      });
    }
  });

  it("reports not found for a version_id that the note doesn't have", async () => {
    const { client } = await clientWith({});

    expect(await call(client, "get_note", { id: 12, version_id: 5 })).toEqual({
      text: "This note has no version with that version_id. Call list_note_versions to find the version_id.",
      isError: true,
    });
  });
});

describe("update_note", () => {
  it("passes only the fields that the agent sent to the service, including null for each field to clear", async () => {
    const { client, update } = await clientWith({});

    const { text, isError } = await call(client, "update_note", {
      id: 12,
      loaded_updated_at: LOADED,
      last_night: null,
      starts_at: null,
      ends_at: null,
    });

    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({
      id: 12,
      updated_at: "2030-01-21T15:00:00.654321Z",
      link: "https://airway.example.test/notes/12",
    });
    expect(update.mock.calls).toEqual([
      [
        {
          id: 12,
          loadedUpdatedAt: Temporal.Instant.from(LOADED),
          lastNight: null,
          startsAt: null,
          endsAt: null,
        },
        AGENT,
      ],
    ]);
  });

  it.each([
    ["no field to change", { loaded_updated_at: null }],
    ["no loaded_updated_at", { body: "Edited." }],
    ["the finding category", { loaded_updated_at: null, category: "finding" }],
  ])("rejects a call with %s without calling the service", async (_name, args) => {
    const { client, update } = await clientWith({});

    expect((await call(client, "update_note", { id: 12, ...args })).isError).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the service's message as invalid input", async () => {
    const message = "A finding note is read-only except for its body.";
    const { client } = await clientWith({
      update: async () =>
        await Promise.resolve({ kind: "invalid", reason: "finding_read_only", message }),
    });

    expect(
      await call(client, "update_note", { id: 12, loaded_updated_at: null, category: "other" }),
    ).toEqual({ text: message, isError: true });
  });
});
