import type { Author } from "@airway/contract/author";
import { PlainDateString } from "@airway/contract/dates";
import type { PatientProfile } from "@airway/contract/profile";
import { parseKeyPairsIntoRecord } from "@opentelemetry/core";
import { z } from "zod";

export enum LogLevel {
  Fatal = "fatal",
  Error = "error",
  Warn = "warn",
  Info = "info",
  Debug = "debug",
  Trace = "trace",
}

/**
 * The server authenticates requests in one of three modes. In `pomerium` mode, it verifies the token
 * that the identity proxy signed. In `tailscale` mode, it reads the identity headers that
 * `tailscale serve` adds. In `none` mode, it treats every request as coming from the
 * configured local person.
 */
export type AuthConfig =
  | {
      mode: "pomerium";
      /**
       * The `aud` and `iss` claims of tokens on /mcp must equal the MCP route's public hostname.
       */
      mcpHost: string;
      jwksUrl: string;
    }
  | { mode: "tailscale" }
  | { mode: "none"; author: Pick<Author, "name" | "email"> };

/** Where the server sends OTLP over HTTP, and the headers that it adds, such as an API key. */
export type OtlpTarget = { endpoint: URL; headers: Record<string, string> };

/**
 * Whether the web app sends telemetry. The server forwards that telemetry to its own OTLP endpoint,
 * so browser telemetry is off when the endpoint is unset. It's also off when the server exports over
 * gRPC, because browsers can't send OTLP over gRPC and airway doesn't translate between protocols.
 */
export type BrowserTelemetry =
  | { kind: "on"; target: OtlpTarget }
  | { kind: "off"; reason: "no_endpoint" | "grpc" };

export type Config = {
  databaseUrl: string;
  /**
   * The URL that the `api` and `agent` pools connect to. It's `databaseUrl` when `DATABASE_READ_URL`
   * is unset.
   */
  readDatabaseUrl: string;
  patient: PatientProfile;
  /** `timeZone` is the home IANA time zone. docs/configuration.md describes its uses. */
  timeZone: string;
  cpapDataPath: string;
  /**
   * `publicUrl` is the web app's public URL. Links to the app start with it, and the `aud` and
   * `iss` claims of tokens on /trpc must equal its hostname.
   */
  publicUrl: URL;
  /** After this home time of day, a used night whose folder is absent counts as missing. */
  dataMissingCutoff: Temporal.PlainTime;
  /** Limits how many worker threads compute nights at once. */
  ingestWorkers: number;
  port: number;
  logLevel: LogLevel;
  auth: AuthConfig;
  browserTelemetry: BrowserTelemetry;
};

// Contains the ICU names of the place zones that Intl supports. Intl's list excludes fixed offsets
// such as -05:00, UTC, and Etc/GMT+5. A fixed offset never shifts for daylight saving time, so it
// would put night boundaries an hour off for half the year.
const PLACES = new Set(Intl.supportedValuesOf("timeZone"));

// Returns whether `zone` is a place's zone name, such as America/Chicago. Intl resolves an alias or
// a current name to its ICU name before the lookup, so Asia/Kolkata and US/Eastern pass.
function isTimeZone(zone: string): boolean {
  try {
    return PLACES.has(
      new Intl.DateTimeFormat(undefined, { timeZone: zone }).resolvedOptions().timeZone,
    );
  } catch {
    return false;
  }
}

const postgresUrl = z.url({ protocol: /^postgres(?:ql)?$/v, error: "must be a postgres:// URL" });

const HttpUrl = z.url({ protocol: /^https?$/v });

const Env = z
  .object({
    DATABASE_URL: postgresUrl,
    DATABASE_READ_URL: postgresUrl.optional(),
    AIRWAY_PATIENT_NAME: z.string().trim().min(1, "must not be blank").max(80),
    AIRWAY_PATIENT_BIRTH_DATE: PlainDateString,
    AIRWAY_ADULT_RULES_FROM_13: z.enum(["true", "false"]).default("false"),
    AIRWAY_TIME_ZONE: z.string().refine(isTimeZone, "must be an IANA time zone"),
    AIRWAY_CPAP_DATA_PATH: z.string().startsWith("/", "must be an absolute path"),
    AIRWAY_PUBLIC_URL: z
      .url({ protocol: /^https?$/v, error: "must be an http(s):// URL" })
      .transform((url) => new URL(url))
      // Links are built from the origin, so a path here would be dropped from every link.
      .refine(({ pathname, search, hash }) => pathname === "/" && search === "" && hash === "", {
        error: "must have no path, query, or fragment",
      }),
    AIRWAY_DATA_MISSING_CUTOFF: z.iso
      .time({ precision: -1, error: "must be a time like 15:00" })
      .default("15:00")
      .transform((time) => Temporal.PlainTime.from(time)),
    AIRWAY_INGEST_WORKERS: z.coerce.number().int().min(1).max(64).default(2),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: z.enum(LogLevel).default(LogLevel.Info),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default(""),
    OTEL_EXPORTER_OTLP_HEADERS: z.string().default(""),
    OTEL_EXPORTER_OTLP_PROTOCOL: z.string().default("http/protobuf"),
  })
  .refine(
    // Accepts a blank endpoint, because instrument.ts treats it as unset. Accepts any gRPC endpoint,
    // because it can be a host and port without a scheme.
    ({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, OTEL_EXPORTER_OTLP_PROTOCOL: protocol }) =>
      endpoint === "" || protocol === "grpc" || HttpUrl.safeParse(endpoint).success,
    { path: ["OTEL_EXPORTER_OTLP_ENDPOINT"], error: "must be an http(s):// URL" },
  );

function toBrowserTelemetry(env: z.infer<typeof Env>): BrowserTelemetry {
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT === "") {
    return { kind: "off", reason: "no_endpoint" };
  }

  if (env.OTEL_EXPORTER_OTLP_PROTOCOL === "grpc") {
    return { kind: "off", reason: "grpc" };
  }

  return {
    kind: "on",
    target: {
      endpoint: new URL(env.OTEL_EXPORTER_OTLP_ENDPOINT),
      headers: parseKeyPairsIntoRecord(env.OTEL_EXPORTER_OTLP_HEADERS),
    },
  };
}

// Every deployment must set `AIRWAY_AUTH`. A deployment that leaves it unset stops instead of
// serving requests without authentication.
const Auth = z.discriminatedUnion(
  "AIRWAY_AUTH",
  [
    z.object({
      AIRWAY_AUTH: z.literal("pomerium"),
      AIRWAY_MCP_HOST: z.hostname("must be a bare hostname"),
      AIRWAY_JWKS_URL: z.url({ protocol: /^https?$/v, error: "must be an http(s):// URL" }),
    }),
    z.object({ AIRWAY_AUTH: z.literal("tailscale") }),
    z.object({
      AIRWAY_AUTH: z.literal("none"),
      AIRWAY_LOCAL_AUTHOR_NAME: z.string().trim().min(1, "must not be blank").max(80),
      AIRWAY_LOCAL_AUTHOR_EMAIL: z.email("must be an email address"),
    }),
  ],
  { error: "must be pomerium, tailscale, or none" },
);

function toAuthConfig(env: z.infer<typeof Auth>): AuthConfig {
  switch (env.AIRWAY_AUTH) {
    case "pomerium": {
      return { mode: "pomerium", mcpHost: env.AIRWAY_MCP_HOST, jwksUrl: env.AIRWAY_JWKS_URL };
    }

    case "tailscale": {
      return { mode: "tailscale" };
    }

    case "none": {
      const { AIRWAY_LOCAL_AUTHOR_NAME: name, AIRWAY_LOCAL_AUTHOR_EMAIL: email } = env;

      return { mode: "none", author: { name, email } };
    }
  }
}

type ConfigParsed = { kind: "parsed"; config: Config };

/**
 * Lists the settings that are missing or malformed. Each problem contains the setting's key and the
 * reason, such as `DATABASE_URL: is required`.
 */
type ConfigInvalid = { kind: "invalid"; problems: string[] };

/** Parses airway's settings from `env`. */
export function parseConfig(env: Record<string, string | undefined>): ConfigParsed | ConfigInvalid {
  const result = z.intersection(Env, Auth).safeParse(env);

  if (!result.success) {
    const problems = result.error.issues.map(({ path, message }) => {
      const key = String(path[0]);

      return `${key}: ${env[key] === undefined ? "is required" : message}`;
    });

    return { kind: "invalid", problems };
  }

  const { data } = result;

  const config: Config = {
    databaseUrl: data.DATABASE_URL,
    readDatabaseUrl: data.DATABASE_READ_URL ?? data.DATABASE_URL,
    patient: {
      name: data.AIRWAY_PATIENT_NAME,
      birthDate: data.AIRWAY_PATIENT_BIRTH_DATE,
      adultRulesFrom13: data.AIRWAY_ADULT_RULES_FROM_13 === "true",
    },
    timeZone: data.AIRWAY_TIME_ZONE,
    cpapDataPath: data.AIRWAY_CPAP_DATA_PATH,
    publicUrl: data.AIRWAY_PUBLIC_URL,
    dataMissingCutoff: data.AIRWAY_DATA_MISSING_CUTOFF,
    ingestWorkers: data.AIRWAY_INGEST_WORKERS,
    port: data.PORT,
    logLevel: data.LOG_LEVEL,
    auth: toAuthConfig(data),
    browserTelemetry: toBrowserTelemetry(data),
  };

  return { kind: "parsed", config };
}
