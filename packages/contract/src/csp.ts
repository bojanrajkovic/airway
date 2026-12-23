/**
 * The web build writes this placeholder into `index.html` as the value of each `nonce` attribute. The server
 * replaces it with a fresh nonce in each response that serves the page.
 */
export const CSP_NONCE = "airway-csp-nonce";

const buildPolicy = (styleSrc: string): string =>
  [
    "default-src 'self'",
    "script-src 'self'",
    styleSrc,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

/**
 * The server sends this Content-Security-Policy with every response except those that serve
 * `index.html`.
 * The browser loads scripts, styles, images, and fonts only from airway's own origin.
 * The policy blocks inline scripts, inline styles, plugins, and framing.
 */
export const CSP = buildPolicy("style-src 'self'");

/**
 * Returns the policy for a response that serves the page. It matches `CSP`, except that `style-src`
 * also allows `<style>` elements whose `nonce` attribute equals `nonce`. React Aria adds two of
 * these elements at runtime.
 */
export const buildPageCsp = (nonce: string): string =>
  buildPolicy(`style-src 'self' 'nonce-${nonce}'`);
