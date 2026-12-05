import { waveformLink, type WaveformRange } from "@airway/contract/api/waveform";
import { Channel, type Author } from "@airway/contract/author";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { errAsync, okAsync } from "neverthrow";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { buildServer } from "../../src/mcp/server.ts";
import type { NightError, Unrecorded } from "../../src/waveform/waveform-service.ts";
import { call, connect, FAILING_SERVICES } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const LINK = "https://airway.example.test/waveform/2030-01-12/a/b";
const ARGS = { night: "2030-01-12", from: "2030-01-13T07:10:00Z", to: "2030-01-13T07:15:00Z" };

/** Connects a client to a server whose waveform service records each range and returns `LINK` or `fail`. */
async function clientWith(
  opened: WaveformRange[],
  fail?: NightError | Unrecorded,
): Promise<Client> {
  const waveform = {
    open: (range: WaveformRange) => {
      opened.push(range);

      return fail === undefined ? okAsync({ link: LINK }) : errAsync(fail);
    },
  };
  const handler = createMcpHandler(() =>
    buildServer(
      {
        services: {
          ...FAILING_SERVICES,
          waveform: { [Channel.Web]: waveform, [Channel.Mcp]: waveform },
        },
        author: AGENT,
        logger: pino({ level: "silent" }),
      },
      "",
    ),
  );

  return await connect(handler.fetch);
}

describe("open_waveform", () => {
  it("returns the link for the night and the stretch", async () => {
    const opened: WaveformRange[] = [];
    const client = await clientWith(opened);

    const { text, isError } = await call(client, "open_waveform", ARGS);

    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({ link: LINK });
    expect(opened.map(waveformLink)).toEqual([
      "/waveform/2030-01-12/2030-01-13T07:10:00Z/2030-01-13T07:15:00Z",
    ]);
  });

  it("keeps two instants in the repeated hour of a fall-back night apart", async () => {
    const opened: WaveformRange[] = [];
    const client = await clientWith(opened);

    // On 3 November 2030, America/Chicago's clocks show 01:30 twice.
    await call(client, "open_waveform", {
      night: "2030-11-02",
      from: "2030-11-03T01:30:00-05:00",
      to: "2030-11-03T01:30:00-06:00",
    });

    expect(opened.map(waveformLink)).toEqual([
      "/waveform/2030-11-02/2030-11-03T06:30:00Z/2030-11-03T07:30:00Z",
    ]);
  });

  it("rejects a stretch that ends before it starts", async () => {
    const opened: WaveformRange[] = [];
    const client = await clientWith(opened);

    const { text, isError } = await call(client, "open_waveform", { ...ARGS, to: ARGS.from });

    expect(isError).toBe(true);
    expect(text).toContain("`from` must be before `to`");
    expect(opened).toEqual([]);
  });

  it("returns not_found for a night with no data", async () => {
    const client = await clientWith([], { kind: "not_found" });

    const { text, isError } = await call(client, "open_waveform", ARGS);

    expect(isError).toBe(true);
    expect(text).toContain("airway has no data for the night 2030-01-12");
  });

  it("returns the times that the night's recordings cover when the stretch has no recording", async () => {
    const client = await clientWith([], {
      kind: "unrecorded",
      recorded: {
        from: Temporal.Instant.from("2030-01-13T03:00:00Z"),
        to: Temporal.Instant.from("2030-01-13T11:30:00Z"),
      },
    });

    const { text, isError } = await call(client, "open_waveform", ARGS);

    expect(isError).toBe(true);
    expect(text).toContain("run from 2030-01-13T03:00:00Z to 2030-01-13T11:30:00Z");
  });

  it("returns not_found for a night without recordings", async () => {
    const client = await clientWith([], { kind: "unrecorded", recorded: null });

    expect((await call(client, "open_waveform", ARGS)).text).toContain("has no recorded signals");
  });
});
