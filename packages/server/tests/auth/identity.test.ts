import { Writable } from "node:stream";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { Channel } from "@airway/contract/author";
import { createIdentifier } from "../../src/auth/identity.ts";
import { testCore } from "../support/core.ts";
import { MCP_HOST, testIssuer, UI_HOST } from "../support/tokens.ts";

const issuer = testIssuer();

describe("createIdentifier with auth off", () => {
  it("returns the configured local person, on the request's channel, when the headers are empty", async () => {
    const { config, logger, clock } = testCore();
    const identify = createIdentifier(config, logger, clock);

    expect(await identify(new Headers(), Channel.Mcp)).toEqual({
      kind: "identified",
      author: { name: "Sam Rivera", email: "sam@example.test", channel: "mcp" },
    });
  });

  it.each([
    [" Sam Rivera ", "Sam Rivera"],
    ["  ", "sam"],
  ])("given the configured name %j, returns an author named %j", async (name, expected) => {
    const { config, logger, clock } = testCore();
    const auth = { mode: "none", author: { email: "sam@example.test", name } } as const;
    const identify = createIdentifier({ ...config, auth }, logger, clock);

    expect(await identify(new Headers(), Channel.Web)).toMatchObject({
      author: { email: "sam@example.test", name: expected, channel: "web" },
    });
  });
});

describe("createIdentifier with Pomerium", () => {
  it("falls back to the email's local part when the token's name is empty", async () => {
    const { config, logger, clock } = testCore();
    const identify = createIdentifier(
      { ...config, auth: { mode: "pomerium", mcpHost: MCP_HOST, jwksUrl: issuer.jwksUrl() } },
      logger,
      clock,
    );
    const token = await issuer.mint(clock(), { host: UI_HOST, noName: true });

    expect(await identify(new Headers({ "X-Pomerium-Jwt-Assertion": token }), Channel.Web)).toEqual(
      {
        kind: "identified",
        author: { email: "sam@example.test", name: "sam", channel: "web" },
      },
    );
  });

  it("logs the failure kind and jose's error for a refused token, and keeps the token out of the log line", async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const now = Temporal.Instant.from("2026-01-15T12:00:00Z");
    const { config } = testCore();
    const identify = createIdentifier(
      { ...config, auth: { mode: "pomerium", mcpHost: MCP_HOST, jwksUrl: issuer.jwksUrl() } },
      pino(sink),
      () => now,
    );
    const token = await issuer.mint(now, {
      host: UI_HOST,
      expiresAt: now.subtract({ seconds: 1 }),
    });

    const outcome = await identify(new Headers({ "X-Pomerium-Jwt-Assertion": token }), Channel.Web);

    expect(outcome.kind).toBe("expired");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"kind":"expired"');
    expect(lines[0]).toContain("ERR_JWT_EXPIRED");
    expect(lines[0]).not.toContain(token);
  });
});
