import { SummaryStep } from "@airway/contract/api/summary";
import { NoteCategory } from "@airway/contract/notes/values";
import { expect, it } from "vitest";
import { createApi } from "../../src/api/trpc.ts";
import { invalidateNoteLists } from "../../src/notes/mutations.ts";
import { createNotesQueries } from "../../src/notes/queries.ts";
import { createTrendsQueries } from "../../src/trends/queries.ts";

it("invalidates the notes list for every filter and the trends page's notes", async () => {
  const api = createApi(() => {
    throw new Error("No query is active, so invalidating the queries shouldn't fetch.");
  });
  const keys = [
    createNotesQueries(api.trpc).list(undefined).queryKey,
    createNotesQueries(api.trpc).list(NoteCategory.Illness).queryKey,
    createTrendsQueries(api.trpc, {
      range: {
        step: SummaryStep.Week,
        from: Temporal.PlainDate.from("2026-09-03"),
        to: Temporal.PlainDate.from("2026-12-01"),
      },
      events: "all",
      night: null,
    }).notes.queryKey,
  ];
  for (const key of keys) {
    api.queryClient.setQueryData(key, []);
  }

  await invalidateNoteLists(api);

  expect(keys.map((key) => api.queryClient.getQueryState(key)?.isInvalidated)).toEqual([
    true,
    true,
    true,
  ]);
});
