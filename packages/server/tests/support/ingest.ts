import type pg from "pg";
import { IngestModule } from "../../src/ingest/module.ts";
import type { AppContext } from "../../src/runtime/context.ts";

/**
 * Builds `IngestModule` from `ctx` on the test database pool `write`. Its night pool is
 * `ctx.nightPool`, which `importContext` sets to compute nights in the test's thread.
 */
export const testIngest = (ctx: AppContext, write: pg.Pool): IngestModule =>
  new IngestModule(ctx, write, ctx.nightPool);
