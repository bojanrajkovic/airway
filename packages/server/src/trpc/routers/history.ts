import { ListHistory } from "@airway/contract/notes/inputs";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";

export const historyRouter = router({
  /** Returns one page of runs, newest first. The store's only error is `unavailable`. */
  list: procedure
    .input(ListHistory)
    .query(
      async ({ ctx, input }) =>
        await toTRPC(ctx.services.history.list(input), () => "SERVICE_UNAVAILABLE"),
    ),
});
