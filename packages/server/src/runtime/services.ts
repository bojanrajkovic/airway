import type { FindingsService } from "../findings/findings-service.ts";
import type { HistoryModule } from "../history/module.ts";
import type { HistoryStore } from "../history/history-store.ts";
import type { RunService } from "../history/run-service.ts";
import type { LinkStore } from "../links/link-store.ts";
import type { LinksModule } from "../links/module.ts";
import type { NotesModule } from "../notes/module.ts";
import type { NotesService } from "../notes/notes-service.ts";
import type { ImportedDataService } from "../query/imported-data-service.ts";
import type { QueryService } from "../query/query-service.ts";
import type { SqlService } from "../sql/sql-service.ts";
import type { StatusService } from "../status.ts";
import type { SummaryService } from "../trends/summary-service.ts";
import type { WaveformService } from "../waveform/waveform-service.ts";
import type { ChannelModule } from "./channel.ts";

/** Holds one channel's copy of the services that the API's procedures call. */
export type Services = {
  query: QueryService;
  sql: SqlService;
  summary: SummaryService;
  waveform: WaveformService;
  links: LinkStore;
  history: HistoryStore;
  notes: NotesService;
  findings: FindingsService;
  /** Reads the device, the night range, and the version. */
  imported: ImportedDataService;
  status: StatusService;
  /** Runs a query and records it in the history. */
  runs: RunService;
};

/** Returns one channel's services, with the links, history, and notes that every channel shares. */
export function createServices(
  { query, sql, summary, waveform, findings, imported, status, runs }: ChannelModule,
  { links }: Pick<LinksModule, "links">,
  { history }: Pick<HistoryModule, "history">,
  { notes }: Pick<NotesModule, "notes">,
): Services {
  return { query, sql, summary, waveform, links, history, notes, findings, imported, status, runs };
}
