// Reads a request's identity from the headers that `tailscale serve` adds. The headers aren't
// signed, so docs/auth.md requires that only Serve can reach airway.
import libmime from "libmime";
import type { Verifier } from "./identity.ts";

/**
 * Reads the login from `Tailscale-User-Login` and the name from `Tailscale-User-Name`. Serve encodes
 * a value that isn't ASCII as RFC 2047 "Q" words. A login can lack a domain suffix, such as
 * `sam@github`, so it isn't checked as an email address.
 */
export const verifyTailscale: Verifier = async (headers) => {
  const login = headers.get("Tailscale-User-Login");
  if (login === null || login === "") {
    return await Promise.resolve({ kind: "missing_identity" });
  }

  const name = headers.get("Tailscale-User-Name");

  return {
    kind: "verified",
    identity: {
      email: libmime.decodeWords(login),
      ...(name !== null && { name: libmime.decodeWords(name) }),
    },
  };
};
