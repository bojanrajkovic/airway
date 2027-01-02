// Works out who a request is from. docs/auth.md describes each mode and every failure.
import type { Author, Channel } from "@airway/contract/author";
import { SpanStatusCode } from "@opentelemetry/api";
import { ATTR_AIRWAY_AUTH_MODE, ATTR_AIRWAY_CHANNEL, ATTR_ERROR_TYPE } from "../attributes.ts";
import type { Config } from "../config.ts";
import type { Logger } from "../logger.ts";
import { inSpanAsync } from "../telemetry.ts";
import { createPomeriumVerifier } from "./pomerium.ts";
import { verifyTailscale } from "./tailscale.ts";

/** Describes why identification failed. Only `provider_unavailable` is a server error. */
export type IdentityFailure = {
  kind:
    | "missing_identity"
    | "invalid_identity"
    | "expired"
    | "wrong_audience"
    | "wrong_issuer"
    | "provider_unavailable";
  cause?: unknown;
};

/** Contains the email and optional name that an identity provider verified for a request. */
type Identity = { email: string; name?: string | undefined };

/** Contains the verified identity of a request. */
type Verified = { kind: "verified"; identity: Identity };

/** Contains the author of an identified request. */
type Identified = { kind: "identified"; author: Author };

/**
 * Checks a request's headers with one provider, such as Pomerium, to find who sent the request.
 * Every verifier returns an identity, and `toAuthor` turns the identity into an author.
 */
export type Verifier = (headers: Headers, channel: Channel) => Promise<Verified | IdentityFailure>;

/** The config fields that `createIdentifier` reads. */
type AuthSettings = Pick<Config, "auth" | "publicUrl">;

/** Finds the author of a request from its headers. */
export type Identify = (
  headers: Headers,
  channel: Channel,
) => Promise<Identified | IdentityFailure>;

/**
 * Builds the author for an identity on a channel. Pomerium sends an empty name, or omits the name,
 * when the profile's name is unset. The author's name is then the email's local part, so an author
 * always has a name.
 */
function toAuthor({ email, name = "" }: Identity, channel: Channel): Author {
  const [localPart = email] = email.split("@");

  return { email, name: name.trim() === "" ? localPart : name.trim(), channel };
}

/** Returns the verifier for the mode set in `config.auth`. */
function verifierFor(config: AuthSettings, clock: () => Temporal.Instant): Verifier {
  const { auth } = config;
  switch (auth.mode) {
    case "none": {
      return async () => await Promise.resolve({ kind: "verified", identity: auth.author });
    }

    case "tailscale": {
      return verifyTailscale;
    }

    case "pomerium": {
      return createPomeriumVerifier(auth, config.publicUrl, clock);
    }
  }
}

/**
 * Builds the function that identifies this server's requests, using the verifier for
 * `config.auth`. The function runs each check in a `requireAuthor` span, and logs a refusal at
 * warn with the failure's kind and cause.
 */
export function createIdentifier(
  config: AuthSettings,
  logger: Logger,
  clock: () => Temporal.Instant,
): Identify {
  const verify = verifierFor(config, clock);
  const log = logger.child({ module: "requireAuthor" });

  return async (headers, channel) =>
    await inSpanAsync("requireAuthor", async (span): Promise<Identified | IdentityFailure> => {
      span.setAttributes({
        [ATTR_AIRWAY_CHANNEL]: channel,
        [ATTR_AIRWAY_AUTH_MODE]: config.auth.mode,
      });

      const outcome = await verify(headers, channel);
      if (outcome.kind === "verified") {
        return { kind: "identified", author: toAuthor(outcome.identity, channel) };
      }

      // A jose claim error contains the token's decoded claims, such as email and name. Logging
      // them is intentional, for debugging.
      log.warn({ channel, kind: outcome.kind, err: outcome.cause }, "request refused");
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute(ATTR_ERROR_TYPE, outcome.kind);
      if (outcome.cause instanceof Error) {
        span.recordException(outcome.cause);
      }

      return outcome;
    });
}
