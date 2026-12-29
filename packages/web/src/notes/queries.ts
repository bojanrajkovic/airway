import type { Api } from "../api/trpc.ts";

// The page fetches a result again once its cached copy is a minute old.
const STALE = { staleTime: 60_000 };

/**
 * Returns query options for the notes pages:
 *
 * - `list()` fetches every note, newest first.
 * - `note(id)` fetches one note.
 * - `versions(id)` fetches every version of a note, newest first.
 * - `finding(id)` fetches a finding note's short code and snapshots.
 *
 * Each route's loader and its page both call `createNotesQueries`, so they share cache keys.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers each query's options type
export function createNotesQueries(trpc: Api["trpc"]) {
  return {
    list: () => trpc.notes.list.queryOptions({}, STALE),
    note: (id: number) => trpc.notes.get.queryOptions({ id }, STALE),
    versions: (id: number) => trpc.notes.versions.queryOptions({ id }, STALE),
    finding: (id: number) => trpc.findings.get.queryOptions({ id }, STALE),
  };
}
