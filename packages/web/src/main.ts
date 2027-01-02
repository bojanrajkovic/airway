import { startTelemetry } from "./telemetry.ts";

// Some browsers don't ship Temporal yet. Those browsers load the polyfill before the app, because
// some of the app's modules use Temporal at the top level.
if (!("Temporal" in globalThis)) {
  await import("temporal-polyfill/global");
}

// The SDK wraps `fetch`, so it starts before the app's modules load. If the
// SDK fails to start, the app runs without telemetry.
await startTelemetry().catch((error: unknown) => {
  console.warn("telemetry failed to start", error);
});

// Turns off zod's eval check before the app's modules build their contract schemas.
await import("./zod.ts");
const { start } = await import("./start.tsx");
const root = document.getElementById("root");

if (root === null) {
  throw new Error("index.html has no #root element");
}

start(root);
