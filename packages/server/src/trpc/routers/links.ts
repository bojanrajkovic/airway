import { LinkCode } from "@airway/contract/api/procedures";
import { TRPCError } from "@trpc/server";
import { procedure, router } from "../init.ts";

export const linksRouter = router({
  /** Returns the builder query or the SQL statement that a short code stores. */
  resolve: procedure.input(LinkCode).query(async ({ ctx, input }) => {
    const target = await ctx.services.links.resolve(input.code);
    if (target.kind === "not_found") {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return target;
  }),
});
