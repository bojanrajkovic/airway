import { procedure, router } from "../init.ts";
import { resultOf } from "./codes.ts";

export const statusRouter = router({
  /** Returns the `AppStatus` for today. */
  status: procedure.query(async ({ ctx }) => resultOf(await ctx.services.status.read(ctx.signal))),
});
