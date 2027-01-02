import { describe, expect, it } from "vitest";
import { Channel } from "@airway/contract/author";
import { verifyTailscale } from "../../src/auth/tailscale.ts";

const verify = async (headers: Record<string, string>) =>
  await verifyTailscale(new Headers(headers), Channel.Web);

describe("verifyTailscale", () => {
  it.each([
    ["sam@example.test", "Sam Rivera", "sam@example.test", "Sam Rivera"],
    ["sam@github", "Sam Rivera", "sam@github", "Sam Rivera"],
    // Serve encodes a value that isn't ASCII, and splits a long one into several words.
    ["sam@example.test", "=?utf-8?q?Sam_Riv=C3=A9ra?=", "sam@example.test", "Sam Rivéra"],
    [
      "sam@example.test",
      "=?utf-8?q?S=C3=A1m_?= =?utf-8?q?Rivera?=",
      "sam@example.test",
      "Sám Rivera",
    ],
    ["=?utf-8?q?s=C3=A1m@example.test?=", "Sam", "sám@example.test", "Sam"],
  ])("reads the login %j and the name %j", async (login, name, email, decoded) => {
    expect(await verify({ "Tailscale-User-Login": login, "Tailscale-User-Name": name })).toEqual({
      kind: "verified",
      identity: { email, name: decoded },
    });
  });

  it("returns an identity without a name when Serve sends none", async () => {
    expect(await verify({ "Tailscale-User-Login": "sam@example.test" })).toEqual({
      kind: "verified",
      identity: { email: "sam@example.test" },
    });
  });

  it.each<[string, Record<string, string>]>([
    ["no headers", {}],
    ["only a name", { "Tailscale-User-Name": "Sam Rivera" }],
    ["an empty login", { "Tailscale-User-Login": "" }],
  ])("refuses a request with %s as missing its identity", async (_, headers) => {
    expect(await verify(headers)).toEqual({ kind: "missing_identity" });
  });
});
