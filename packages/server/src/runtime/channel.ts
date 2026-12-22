import { Channel } from "@airway/contract/author";
import type { Pools } from "../db/pools.ts";
import { QueryRunner, type QueryPool } from "../db/run.ts";
import { FindingsService } from "../findings/findings-service.ts";
import type { HistoryModule } from "../history/module.ts";
import { RunService } from "../history/run-service.ts";
import type { LinksModule } from "../links/module.ts";
import { ImportedDataService } from "../query/imported-data-service.ts";
import { QueryService } from "../query/query-service.ts";
import { SqlService } from "../sql/sql-service.ts";
import { SummaryService } from "../trends/summary-service.ts";
import { WaveformService } from "../waveform/waveform-service.ts";
import type { CoreModule } from "./core.ts";

/** Names the pool that runs each channel's queries, so agents can't use up the web app's pool. */
const POOLS: Record<Channel, QueryPool> = { [Channel.Web]: "api", [Channel.Mcp]: "agent" };

/** Builds the services that run one channel's queries. Findings write through the write pool. */
export class ChannelModule {
  readonly query: QueryService;
  readonly sql: SqlService;
  readonly summary: SummaryService;
  readonly imported: ImportedDataService;
  readonly waveform: WaveformService;
  readonly findings: FindingsService;
  readonly runs: RunService;

  constructor(
    { config, logger, clock, folder }: Pick<CoreModule, "config" | "logger" | "clock" | "folder">,
    pools: Pick<Pools, QueryPool | "write">,
    { links }: Pick<LinksModule, "links">,
    { history }: Pick<HistoryModule, "history">,
    channel: Channel,
  ) {
    const pool = POOLS[channel];
    const runner = new QueryRunner(pools[pool], pool, logger, pools.write.pool);

    this.query = new QueryService(runner, clock, config.timeZone);
    this.sql = new SqlService(runner);
    this.summary = new SummaryService(runner, config.publicUrl, clock, {
      zone: config.timeZone,
      cutoff: config.dataMissingCutoff,
    });
    this.imported = new ImportedDataService(runner);
    this.waveform = new WaveformService(runner, folder, config, logger);
    this.findings = new FindingsService(pools.write.db, links, this.query, clock, logger, channel);
    this.runs = new RunService({ query: this.query, sql: this.sql, links, history }, channel);
  }
}
