// Reads a request's identity from Pomerium's signed token. docs/auth.md describes what the
// verifier checks and why.
import { Channel } from "@airway/contract/author";
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";
import type { AuthConfig } from "../config.ts";
import type { IdentityFailure, Verifier } from "./identity.ts";

/** Pomerium sends its signed identity token in this header. */
const TOKEN_HEADER = "X-Pomerium-Jwt-Assertion";

/** The algorithms that Pomerium signs tokens with. The algorithm depends on the type of signing key. */
const ALGORITHMS = ["ES256", "ES384", "RS256"];

/**
 * Maps an error from jose to a kind of identity failure. A bad token is the caller's fault. Any
 * other error, such as a JWKS fetch that failed or timed out, is the key server's fault.
 * `classify` returns `provider_unavailable` for those errors, because the token may still be valid.
 */
export function classify(error: unknown): IdentityFailure["kind"] {
  if (error instanceof errors.JWTExpired) {
    return "expired";
  }

  if (error instanceof errors.JWTClaimValidationFailed) {
    if (error.claim === "aud") {
      return "wrong_audience";
    }

    return error.claim === "iss" ? "wrong_issuer" : "invalid_identity";
  }

  const tokenProblem =
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWTInvalid ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JOSENotSupported ||
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWKSMultipleMatchingKeys;

  return tokenProblem ? "invalid_identity" : "provider_unavailable";
}

const Claims = z.object({ email: z.email(), name: z.string().optional() });

/**
 * Verifies the token in `X-Pomerium-Jwt-Assertion` against the JWKS at `jwksUrl`. The jose library
 * fetches the JWKS on first use and caches it. The token must:
 *
 * - be signed with an algorithm in `ALGORITHMS`
 * - be unexpired at `clock()`
 * - contain an email
 * - have `aud` and `iss` set to the channel's host
 *
 * The web channel's host is `publicUrl`'s hostname, and the MCP channel's host is `auth.mcpHost`.
 * The verifier ignores the Host and X-Forwarded-Host headers.
 */
export function createPomeriumVerifier(
  auth: Extract<AuthConfig, { mode: "pomerium" }>,
  publicUrl: URL,
  clock: () => Temporal.Instant,
): Verifier {
  const jwks = createRemoteJWKSet(new URL(auth.jwksUrl));
  const hosts: Record<Channel, string> = {
    [Channel.Web]: publicUrl.hostname,
    [Channel.Mcp]: auth.mcpHost,
  };

  return async (headers, channel) => {
    const token = headers.get(TOKEN_HEADER);
    if (token === null) {
      return { kind: "missing_identity" };
    }

    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        algorithms: ALGORITHMS,
        audience: hosts[channel],
        issuer: hosts[channel],
        currentDate: new Date(clock().epochMilliseconds),
      }));
    } catch (error) {
      return { kind: classify(error), cause: error };
    }

    const claims = Claims.safeParse(payload);

    return claims.success
      ? { kind: "verified", identity: claims.data }
      : { kind: "invalid_identity" };
  };
}
