import { AGENT_ROW_LIMIT } from "@airway/contract/api/agent";
import { WEB_ROW_LIMIT } from "@airway/contract/api/query";
import { Channel } from "@airway/contract/author";
import type { DbModule } from "../db/module.ts";
import type { QueryPool } from "../db/run.ts";
import { FindingsService } from "../findings/findings-service.ts";
import type { HistoryModule } from "../history/module.ts";
import { RunService } from "../history/run-service.ts";
import type { LinksModule } from "../links/module.ts";
import { ImportedDataService } from "../query/imported-data-service.ts";
import { QueryService } from "../query/query-service.ts";
import { SqlService } from "../sql/sql-service.ts";
import { StatusService } from "../status.ts";
import { SummaryService } from "../trends/summary-service.ts";
import { WaveformService } from "../waveform/waveform-service.ts";
import type { CoreModule } from "./core.ts";

/** Names the pool that runs each channel's queries, so agents can't use up the web app's pool. */
const POOLS: Record<Channel, QueryPool> = { [Channel.Web]: "api", [Channel.Mcp]: "agent" };

/** Sets the maximum number of rows that a SQL statement returns on each channel. */
const SQL_ROW_LIMITS: Record<Channel, number> = {
  [Channel.Web]: WEB_ROW_LIMIT,
  [Channel.Mcp]: AGENT_ROW_LIMIT,
};

/** Builds the services that run one channel's queries. Findings write through the write pool. */
export class ChannelModule {
  readonly query: QueryService;
  readonly sql: SqlService;
  readonly summary: SummaryService;
  readonly imported: ImportedDataService;
  readonly status: StatusService;
  readonly waveform: WaveformService;
  readonly findings: FindingsService;
  readonly runs: RunService;

  constructor(
    { config, logger, clock, folder }: Pick<CoreModule, "config" | "logger" | "clock" | "folder">,
    db: Pick<DbModule, "write" | "runner">,
    { links }: Pick<LinksModule, "links">,
    { history }: Pick<HistoryModule, "history">,
    channel: Channel,
  ) {
    const runner = db.runner(POOLS[channel]);

    this.query = new QueryService(runner, clock, config.timeZone);
    this.sql = new SqlService(runner);
    this.summary = new SummaryService(runner, config.publicUrl, clock, {
      zone: config.timeZone,
      cutoff: config.dataMissingCutoff,
    });
    this.imported = new ImportedDataService(runner);
    this.status = new StatusService(this.imported, { config, clock });
    this.waveform = new WaveformService(runner, folder, config, logger);
    this.findings = new FindingsService(db.write.db, links, this.query, clock, logger);
    this.runs = new RunService(
      { query: this.query, sql: this.sql, links, history },
      SQL_ROW_LIMITS[channel],
    );
  }
}
