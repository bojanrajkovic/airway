import { errors } from "jose";
import { describe, expect, it } from "vitest";
import { Channel } from "@airway/contract/author";
import { classify, createPomeriumVerifier } from "../../src/auth/pomerium.ts";
import { MCP_HOST, testIssuer, UI_HOST, type TestIssuer } from "../support/tokens.ts";

const issuer = testIssuer();
const NOW = Temporal.Instant.from("2026-01-15T12:00:00Z");

describe("classify", () => {
  const claimFailure = (claim: string): errors.JWTClaimValidationFailed =>
    new errors.JWTClaimValidationFailed("unexpected claim", {}, claim, "check_failed");

  it.each<[string, unknown, string]>([
    ["an expired token", new errors.JWTExpired("expired", {}), "expired"],
    ["a wrong aud", claimFailure("aud"), "wrong_audience"],
    ["a wrong iss", claimFailure("iss"), "wrong_issuer"],
    ["a token used before nbf", claimFailure("nbf"), "invalid_identity"],
    ["a bad signature", new errors.JWSSignatureVerificationFailed(), "invalid_identity"],
    ["a disallowed alg", new errors.JOSEAlgNotAllowed("none"), "invalid_identity"],
    ["a malformed token", new errors.JWSInvalid("bad"), "invalid_identity"],
    ["a key that's missing from the JWKS", new errors.JWKSNoMatchingKey(), "invalid_identity"],
    ["a JWKS timeout", new errors.JWKSTimeout(), "provider_unavailable"],
    ["an invalid JWKS", new errors.JWKSInvalid("bad"), "provider_unavailable"],
    ["a failed fetch", new TypeError("fetch failed"), "provider_unavailable"],
  ])("treats %s as %s", (_, error, kind) => {
    expect(classify(error)).toBe(kind);
  });
});

const verifier = ({ jwksUrl }: TestIssuer = issuer): ReturnType<typeof createPomeriumVerifier> =>
  createPomeriumVerifier(
    { mode: "pomerium", mcpHost: MCP_HOST, jwksUrl: jwksUrl() },
    new URL(`https://${UI_HOST}`),
    () => NOW,
  );
const withToken = (token: string): Headers => new Headers({ "X-Pomerium-Jwt-Assertion": token });

describe.each(["ES384", "RS256"] as const)(
  "createPomeriumVerifier with an %s token",
  (algorithm) => {
    const signer = testIssuer(algorithm);

    it("accepts the token", async () => {
      const token = await signer.mint(NOW, { host: UI_HOST });

      expect(await verifier(signer)(withToken(token), Channel.Web)).toMatchObject({
        kind: "verified",
      });
    });
  },
);

describe("createPomeriumVerifier", () => {
  it("returns the token's email and name", async () => {
    const result = await verifier()(
      withToken(await issuer.mint(NOW, { host: UI_HOST })),
      Channel.Web,
    );

    expect(result).toEqual({
      kind: "verified",
      identity: { email: "sam@example.test", name: "Sam Rivera" },
    });
  });

  it("returns missing_identity for a request without a token", async () => {
    const result = await verifier()(new Headers(), Channel.Web);

    expect(result).toEqual({ kind: "missing_identity" });
  });

  it("keeps jose's error as the cause of a refusal", async () => {
    const token = await issuer.mint(NOW, {
      host: UI_HOST,
      expiresAt: NOW.subtract({ seconds: 1 }),
    });

    expect(await verifier()(withToken(token), Channel.Web)).toEqual({
      kind: "expired",
      // oxlint-disable-next-line typescript/no-unsafe-assignment -- Vitest types matchers as any
      cause: expect.any(errors.JWTExpired),
    });
  });
});
