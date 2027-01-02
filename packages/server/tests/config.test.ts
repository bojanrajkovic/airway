import { describe, expect, it } from "vitest";
import { parseConfig, type Config } from "../src/config.ts";

const VALID = {
  DATABASE_URL: "postgres://airway:secret@db.test:5432/airway",
  AIRWAY_PATIENT_NAME: "Test Patient",
  AIRWAY_PATIENT_BIRTH_DATE: "2012-06-15",
  AIRWAY_TIME_ZONE: "America/Chicago",
  AIRWAY_CPAP_DATA_PATH: "/cpap-data",
  AIRWAY_PUBLIC_URL: "https://airway.example.test",
  AIRWAY_AUTH: "none",
  AIRWAY_LOCAL_AUTHOR_NAME: "Sam Rivera",
  AIRWAY_LOCAL_AUTHOR_EMAIL: "sam@example.test",
};

const { AIRWAY_LOCAL_AUTHOR_NAME, AIRWAY_LOCAL_AUTHOR_EMAIL, ...SHARED } = VALID;
const POMERIUM = {
  ...SHARED,
  AIRWAY_AUTH: "pomerium",
  AIRWAY_MCP_HOST: "airway-mcp.example.test",
  AIRWAY_JWKS_URL: "http://pomerium.example.test/.well-known/pomerium/jwks.json",
};

const problems = (env: Record<string, string | undefined>): string[] => {
  const outcome = parseConfig(env);

  return outcome.kind === "invalid" ? outcome.problems : [];
};

/** Returns the config parsed from `env`. A missing or malformed setting fails the test. */
function configOf(env: Record<string, string | undefined>): Config {
  const outcome = parseConfig(env);
  if (outcome.kind === "invalid") {
    throw new Error(outcome.problems.join("\n"));
  }

  return outcome.config;
}

describe("parseConfig", () => {
  it("parses a complete environment, with defaults for the optional keys", () => {
    const config = configOf(VALID);

    expect(config.readDatabaseUrl).toBe(VALID.DATABASE_URL);
    expect(config.port).toBe(3000);
    expect(config.logLevel).toBe("info");
    expect(config.patient.adultRulesFrom13).toBe(false);
    expect(config.patient.birthDate.equals("2012-06-15")).toBe(true);
    expect(config.dataMissingCutoff.toString()).toBe("15:00:00");
    expect(config.ingestWorkers).toBe(2);
    expect(config.publicUrl.href).toBe("https://airway.example.test/");
    expect(config.auth).toEqual({
      mode: "none",
      author: { name: AIRWAY_LOCAL_AUTHOR_NAME, email: AIRWAY_LOCAL_AUTHOR_EMAIL },
    });
  });

  it.each([
    [{}, { kind: "off", reason: "no_endpoint" }],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "" }, { kind: "off", reason: "no_endpoint" }],
    [
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "otlp.example.test:4317",
        OTEL_EXPORTER_OTLP_PROTOCOL: "grpc",
      },
      { kind: "off", reason: "grpc" },
    ],
    [
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
        OTEL_EXPORTER_OTLP_HEADERS: "x-api-key=a%20key,x-team=airway",
      },
      {
        kind: "on",
        target: {
          endpoint: new URL("https://otlp.example.test"),
          headers: { "x-api-key": "a key", "x-team": "airway" },
        },
      },
    ],
  ])("parses the browser telemetry setting from %o", (otel, expected) => {
    expect(configOf({ ...VALID, ...otel }).browserTelemetry).toEqual(expected);
  });

  it("reads the query pools' URL from DATABASE_READ_URL", () => {
    const url = "postgres://airway:secret@db-read.test:5432/airway";
    const config = configOf({ ...VALID, DATABASE_READ_URL: url });

    expect(config.databaseUrl).toBe(VALID.DATABASE_URL);
    expect(config.readDatabaseUrl).toBe(url);
  });

  it("parses a data-missing cutoff", () => {
    const config = configOf({ ...VALID, AIRWAY_DATA_MISSING_CUTOFF: "09:30" });

    expect(config.dataMissingCutoff.toString()).toBe("09:30:00");
  });

  it("parses tailscale mode without any other auth settings", () => {
    expect(configOf({ ...SHARED, AIRWAY_AUTH: "tailscale" }).auth).toEqual({ mode: "tailscale" });
  });

  it("parses pomerium mode without the local author's settings", () => {
    expect(configOf(POMERIUM).auth).toEqual({
      mode: "pomerium",
      mcpHost: "airway-mcp.example.test",
      jwksUrl: "http://pomerium.example.test/.well-known/pomerium/jwks.json",
    });
  });

  it.each(["AIRWAY_MCP_HOST", "AIRWAY_JWKS_URL"])(
    "names %s when it's missing in pomerium mode",
    (key) => {
      expect(problems({ ...POMERIUM, [key]: undefined })).toEqual([`${key}: is required`]);
    },
  );

  it.each([
    ["AIRWAY_AUTH", "off"],
    ["AIRWAY_MCP_HOST", "airway-mcp.example.test:443"],
    ["AIRWAY_JWKS_URL", "file:///jwks.json"],
  ])("names %s when it's malformed in pomerium mode", (key, value) => {
    expect(problems({ ...POMERIUM, [key]: value })).toEqual([
      expect.stringMatching(new RegExp(`^${key}: `, "v")),
    ]);
  });

  it.each(Object.keys(VALID))("names %s when it's missing", (key) => {
    expect(problems({ ...VALID, [key]: undefined })).toEqual([
      expect.stringMatching(new RegExp(`^${key}: `, "v")),
    ]);
  });

  it.each([
    ["DATABASE_URL", "mysql://db.test/airway"],
    ["AIRWAY_PATIENT_NAME", "   "],
    ["AIRWAY_PATIENT_BIRTH_DATE", "2012-13-45"],
    ["AIRWAY_ADULT_RULES_FROM_13", "yes"],
    ["AIRWAY_TIME_ZONE", "America/Atlantis"],
    ["AIRWAY_TIME_ZONE", "-06:00"],
    ["AIRWAY_TIME_ZONE", "Etc/UTC"],
    ["AIRWAY_CPAP_DATA_PATH", "relative/cpap-data"],
    ["AIRWAY_PUBLIC_URL", "airway.example.test"],
    ["AIRWAY_PUBLIC_URL", "https://airway.example.test/app"],
    ["AIRWAY_DATA_MISSING_CUTOFF", "3pm"],
    ["AIRWAY_DATA_MISSING_CUTOFF", "25:00"],
    ["AIRWAY_INGEST_WORKERS", "0"],
    ["AIRWAY_INGEST_WORKERS", "1.5"],
    ["PORT", "70000"],
    ["LOG_LEVEL", "verbose"],
    ["AIRWAY_LOCAL_AUTHOR_NAME", " "],
    ["AIRWAY_LOCAL_AUTHOR_EMAIL", "sam"],
  ])("names %s when it's malformed", (key, value) => {
    expect(problems({ ...VALID, [key]: value })).toEqual([
      expect.stringMatching(new RegExp(`^${key}: `, "v")),
    ]);
  });
});
