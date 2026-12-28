/**
 * The server sends this Content-Security-Policy with every response.
 * The browser loads scripts, styles, images, and fonts only from airway's own origin.
 * The policy blocks inline scripts, plugins, and framing.
 *
 * The policy allows inline styles, because component libraries add `<style>` elements at runtime,
 * and some libraries can't set a `nonce` attribute on them.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
