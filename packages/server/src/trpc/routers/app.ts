import { toAppStatus } from "../../status.ts";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { runCode } from "./codes.ts";

// `read` returns nulls for a statement that Postgres rejects, so no error uses this code.
const code = runCode("INTERNAL_SERVER_ERROR");

export const statusRouter = router({
  /** Returns the `AppStatus` for today, read on the caller's pool. */
  status: procedure.query(
    async ({ ctx }) =>
      await toTRPC(
        ctx.services.imported[ctx.author.channel]
          .read(ctx.signal)
          .map((imported) => toAppStatus(ctx.app, imported)),
        code,
      ),
  ),
});
