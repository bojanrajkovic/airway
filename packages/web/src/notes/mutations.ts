import { useMutation } from "@tanstack/react-query";
import type { Api } from "../api/trpc.ts";

/**
 * Marks every cached `notes.list` result stale, whatever its input, so the notes list and the
 * trends page fetch their notes again.
 */
export async function invalidateNoteLists(api: Api): Promise<void> {
  await api.queryClient.invalidateQueries({ queryKey: api.trpc.notes.list.pathKey() });
}

/** Returns a mutation that calls `notes.add` and then marks every `notes.list` result stale. */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the mutation's types
export function useAddNote(api: Api) {
  return useMutation(
    api.trpc.notes.add.mutationOptions({
      // The page navigates without waiting for the lists to fetch again.
      onSuccess: () => {
        void invalidateNoteLists(api);
      },
    }),
  );
}
