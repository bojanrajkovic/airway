import type { HistoryEntryView } from "@airway/contract/api/procedures";
import { Channel } from "@airway/contract/author";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { querySpec } from "./results.ts";

const SAM = { email: "sam@example.com", name: "Sam Example", channel: Channel.Web };
const AGENT = { ...SAM, channel: Channel.Mcp };
const ALEX = { email: "alex@example.com", name: "Alex Example", channel: Channel.Web };

/** Returns four synthetic runs, newest first: three builder queries and one SQL statement. */
export function historyEntries(): HistoryEntryView[] {
  return [
    {
      id: 4,
      shortCode: "k3m9x2pq7a",
      target: {
        kind: ShortLinkKind.Spec,
        spec: querySpec({
          v: 1,
          dataset: "events",
          nights: { last: 90 },
          filters: [{ column: "duration", op: ">=", value: 10 }],
          calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
          breakdowns: ["type"],
          granularity: "week",
        }),
      },
      author: SAM,
      ranAt: Temporal.Instant.from("2026-12-03T02:14:00Z"),
      rowCount: 44,
      truncated: false,
    },
    {
      id: 3,
      shortCode: "7d2hw4n8ce",
      target: {
        kind: ShortLinkKind.Sql,
        text: "select night, count(*) as events\nfrom events\ngroup by night",
      },
      author: AGENT,
      ranAt: Temporal.Instant.from("2026-12-02T13:47:00Z"),
      rowCount: 31,
      truncated: false,
    },
    {
      id: 2,
      shortCode: "q5tz9b3mr1",
      target: {
        kind: ShortLinkKind.Spec,
        spec: querySpec({
          v: 1,
          dataset: "nights",
          nights: { from: "2026-11-01", to: "2026-11-30" },
          calculations: [{ op: "AVG", column: "leak_p95" }],
          granularity: "night",
        }),
      },
      author: ALEX,
      ranAt: Temporal.Instant.from("2026-12-02T03:03:00Z"),
      rowCount: 1,
      truncated: false,
    },
    {
      id: 1,
      shortCode: "h8c4vwe6ks",
      target: {
        kind: ShortLinkKind.Spec,
        spec: querySpec({
          v: 1,
          dataset: "events",
          nights: { last: 7 },
          calculations: [{ op: "COUNT" }],
          breakdowns: ["type", "hour_of_night"],
          limit: 100,
        }),
      },
      author: AGENT,
      ranAt: Temporal.Instant.from("2026-12-01T14:15:00Z"),
      rowCount: 100,
      truncated: true,
    },
  ];
}
