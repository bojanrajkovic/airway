# Auth

airway runs behind an identity proxy that signs in each person and names them on every request. The server checks that identity on the web app's API (`/trpc` and `/recordings`), on the browser's telemetry (`/v1`), and on MCP (`/mcp`), and turns it into an author. An author says who made the request, and whether it came from the web app or an agent. Notes and query history record that author.

`AIRWAY_AUTH` picks how the server finds the author. It's required and has no default, so a server started without it stops at startup instead of serving requests with no author check.

| Mode | Who the author is | Used for |
|---|---|---|
| `pomerium` | the person named in the proxy's verified token | production |
| `tailscale` | the person named in the identity headers from [`tailscale serve`](https://tailscale.com/kb/1312/serve) | production on a tailnet |
| `none` | the person in `AIRWAY_LOCAL_AUTHOR_NAME` and `AIRWAY_LOCAL_AUTHOR_EMAIL`, for every request | local dev, Playwright, and running airway with no proxy |

With `none`, the server logs a warning at every startup. [Configuration](configuration.md) lists each mode's settings.

Each mode is a verifier, a function that reads an identity from a request's headers. To support another identity provider, write a verifier in `src/auth/` and add an `AIRWAY_AUTH` value.

## What's checked

`createApp` mounts `requireAuthor` on `/trpc/*`, `/recordings/*`, `/v1/*`, and `/mcp`, in one place, so every route under those paths runs it. Static files, `/healthz`, and `/readyz` skip it.

The path sets the author's channel: `/trpc`, `/recordings`, and `/v1` are `web`, and `/mcp` is `mcp`. The app shows an `mcp` author as "Agent for Sam".

```mermaid
flowchart TD
  R[request on /trpc, /recordings, /v1, or /mcp] --> M{AIRWAY_AUTH}
  M -- none --> L[author: the local person]
  M -- tailscale --> T{Tailscale-User-Login?}
  T -- missing --> F403
  T -- present --> A
  M -- pomerium --> H{X-Pomerium-Jwt-Assertion?}
  H -- missing --> F403[403]
  H -- present --> V{verify against the JWKS}
  V -- JWKS unreachable --> F503[503]
  V -- token problem --> F403
  V -- valid --> A[author from email and name]
  L --> N[route runs with c.var.author]
  A --> N
```

With `pomerium`, a token must:

- be signed with ES256, ES384, or RS256 by a key in the JWKS at `AIRWAY_JWKS_URL`. Pomerium uses ES256 for a P-256 signing key, ES384 for a P-384 key, and RS256 for an RSA key. An RSA key must have at least 2048 bits. jose fetches the JWKS on first use, caches it, and refetches when a token names a key it hasn't seen.
- name the channel's host as both `aud` and `iss`: the hostname of `AIRWAY_PUBLIC_URL` for the `web` channel, and `AIRWAY_MCP_HOST` for `mcp`. Pomerium sets both to the route's bare hostname.
- not have expired.
- carry an `email`.

The server compares the token with the configured hosts only, and ignores the `Host` and `X-Forwarded-Host` headers. Pomerium rewrites `Host` to the internal address, and a client can set `X-Forwarded-Host` to anything.

The author's name is the token's `name` claim. When the claim is empty, as it is for a Google profile with no name, the server uses the email's local part.

## Tailscale

With `tailscale`, the author's email is the `Tailscale-User-Login` header, and the name is `Tailscale-User-Name`. Serve sends a value that isn't ASCII in RFC 2047 "Q" encoding, and the server decodes it. The login isn't always an email address: a tailnet that signs in with GitHub has logins such as `sam@github`. An empty or missing name falls back to the login's part before the `@`. The channel comes from the path, as with Pomerium, so one hostname serves both the web app and MCP.

The headers aren't signed. Serve removes the copies that a client sends, so the headers can be trusted only when Serve is the one way to reach airway. Anyone who can reach airway's port directly can act as any person. The server listens on every interface, so limit who can reach the port ([Operations](operations.md#run-behind-tailscale-serve)).

Serve adds no identity headers to these requests, so the server refuses them:

- Requests through [Funnel](https://tailscale.com/kb/1223/funnel), Tailscale's public URLs. A client that needs a public URL, such as a claude.ai connector, can't use this mode. A client on the tailnet, such as Claude Code on a tailnet device, can.
- Requests from tagged devices.

## Failures

When a token check fails, the server responds with a JSON body that contains the failure kind, such as `{"error": "expired"}`. The server logs verification errors at `warn` with the kind, the channel, and the underlying jose or fetch error. The jose error includes the failed check's code, claim, reason, and message. For a failed claim check, it also includes the token's decoded claims, with the email and name, for debugging. The server leaves the raw token out of the log. The span records the kind as `error.type`. It also records the error's class, message, and stack, but omits the claims.

| Kind | Status | Cause |
|---|---|---|
| `missing_identity` | 403 | no `X-Pomerium-Jwt-Assertion` header, or with `tailscale`, no `Tailscale-User-Login` header |
| `invalid_identity` | 403 | a bad signature, an unknown key, an unsupported algorithm such as `none`, a malformed token, or no email |
| `expired` | 403 | past its `exp` |
| `wrong_issuer` | 403 | `iss` isn't the channel's host. A token for another host fails here first, because jose checks `iss` before `aud` |
| `wrong_audience` | 403 | `aud` isn't the channel's host |
| `provider_unavailable` | 503 | the identity provider couldn't be reached; with Pomerium, the JWKS couldn't be fetched or read. The token may be valid, so the status is a server error |
