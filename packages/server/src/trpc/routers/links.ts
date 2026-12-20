import { LinkCode } from "@airway/contract/api/procedures";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { ResolveError } from "../../links/link-service.ts";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";

const code = (error: ResolveError): TRPC_ERROR_CODE_KEY => {
  switch (error.kind) {
    case "not_found":
      return "NOT_FOUND";
    case "unavailable":
      return "SERVICE_UNAVAILABLE";
    case "code_collision":
      return "INTERNAL_SERVER_ERROR";
  }
};

export const linksRouter = router({
  /** Returns the builder query or the SQL statement that a short code stores. */
  resolve: procedure
    .input(LinkCode)
    .query(async ({ ctx, input }) => await toTRPC(ctx.services.links.resolve(input.code), code)),
});
