import { ListHistory } from "@airway/contract/notes/inputs";
import { procedure, router } from "../init.ts";

export const historyRouter = router({
  /** Returns one page of runs, newest first. */
  list: procedure
    .input(ListHistory)
    .query(async ({ ctx, input }) => await ctx.services.history.list(input)),
});
