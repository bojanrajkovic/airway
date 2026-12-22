import { AGENT_ROW_LIMIT } from "@airway/contract/api/agent";
import { WEB_ROW_LIMIT } from "@airway/contract/api/query";
import { Channel } from "@airway/contract/author";
import type { DbModule } from "../db/module.ts";
import type { QueryRunner } from "../db/run.ts";
import { FindingsService } from "../findings/findings-service.ts";
import type { HistoryStore } from "../history/history-store.ts";
import type { HistoryModule } from "../history/module.ts";
import { RunService } from "../history/run-service.ts";
import type { LinkStore } from "../links/link-store.ts";
import type { LinksModule } from "../links/module.ts";
import type { NotesModule } from "../notes/module.ts";
import type { NotesService } from "../notes/notes-service.ts";
import { ImportedDataService } from "../query/imported-data-service.ts";
import { QueryService } from "../query/query-service.ts";
import { SqlService } from "../sql/sql-service.ts";
import { StatusService } from "../status.ts";
import { SummaryService } from "../trends/summary-service.ts";
import { WaveformService } from "../waveform/waveform-service.ts";
import type { CoreModule } from "./core.ts";

type Core = Pick<CoreModule, "config" | "logger" | "clock" | "folder">;

/** Holds the modules that both channels share. Each one writes through the write pool. */
export type SharedModules = {
  links: Pick<LinksModule, "links">;
  history: Pick<HistoryModule, "history">;
  notes: Pick<NotesModule, "notes">;
};

/**
 * Builds the services that run one channel's queries on `runner`. The class also has the links,
 * history, and notes services that both channels share. `FindingsService` writes through the write
 * pool.
 */
export abstract class ChannelModule {
  abstract readonly channel: Channel;
  readonly query: QueryService;
  readonly sql: SqlService;
  readonly summary: SummaryService;
  readonly imported: ImportedDataService;
  readonly status: StatusService;
  readonly waveform: WaveformService;
  readonly findings: FindingsService;
  readonly runs: RunService;
  readonly links: LinkStore;
  readonly history: HistoryStore;
  readonly notes: NotesService;

  protected constructor(
    { config, logger, clock, folder }: Core,
    db: Pick<DbModule, "write">,
    runner: QueryRunner,
    shared: SharedModules,
    sqlRowLimit: number,
  ) {
    this.links = shared.links.links;
    this.history = shared.history.history;
    this.notes = shared.notes.notes;

    this.query = new QueryService(runner, clock, config.timeZone);
    this.sql = new SqlService(runner);
    this.summary = new SummaryService(runner, config.publicUrl, clock, {
      zone: config.timeZone,
      cutoff: config.dataMissingCutoff,
    });
    this.imported = new ImportedDataService(runner);
    this.status = new StatusService(this.imported, { config, clock, logger });
    this.waveform = new WaveformService(runner, folder, config, logger);
    this.findings = new FindingsService(db.write.db, this.links, this.query, clock, logger);
    this.runs = new RunService(
      { query: this.query, sql: this.sql, links: this.links, history: this.history },
      sqlRowLimit,
    );
  }
}

/** Runs the web app's queries on the `api` pool. A SQL statement returns up to `WEB_ROW_LIMIT` rows. */
export class WebChannel extends ChannelModule {
  readonly channel = Channel.Web;

  constructor(core: Core, db: Pick<DbModule, "write" | "runner">, shared: SharedModules) {
    super(core, db, db.runner("api"), shared, WEB_ROW_LIMIT);
  }
}

/**
 * Runs agents' queries on the `agent` pool, so agents can't use up the web app's connections. A SQL
 * statement returns up to `AGENT_ROW_LIMIT` rows.
 */
export class McpChannel extends ChannelModule {
  readonly channel = Channel.Mcp;

  constructor(core: Core, db: Pick<DbModule, "write" | "runner">, shared: SharedModules) {
    super(core, db, db.runner("agent"), shared, AGENT_ROW_LIMIT);
  }
}
