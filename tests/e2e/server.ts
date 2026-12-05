// The config loads before global setup starts the server, so the port is chosen up front.
// AIRWAY_E2E_PORT overrides the default.
export const PORT = Number(process.env["AIRWAY_E2E_PORT"] ?? 3900);

export const BASE_URL = `http://127.0.0.1:${String(PORT)}`;
