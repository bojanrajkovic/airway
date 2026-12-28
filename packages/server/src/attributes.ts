// Attribute keys for the server's spans, span events, metrics, and resource. The "Attribute keys"
// section of docs/observability.md says how to name the constant for a new key. Don't change an
// existing string, because dashboards and alert rules match it.

// Re-exports the standard keys that the package's main entry point exports.
export {
  ATTR_DB_QUERY_TEXT,
  ATTR_ERROR_TYPE,
  ATTR_RPC_METHOD,
  ATTR_RPC_SYSTEM_NAME,
  ATTR_SERVICE_INSTANCE_ID,
  ATTR_SERVICE_VERSION,
  ATTR_URL_QUERY,
} from "@opentelemetry/semantic-conventions";

// Copies the standard keys that only the package's incubating entry point exports. A minor release
// can make breaking changes to that entry point, so the package's README recommends copying the keys.
export const ATTR_DB_CLIENT_CONNECTION_POOL_NAME = "db.client.connection.pool.name";
export const ATTR_DB_CLIENT_CONNECTION_STATE = "db.client.connection.state";
export const ATTR_GEN_AI_OPERATION_NAME = "gen_ai.operation.name";
export const ATTR_GEN_AI_TOOL_NAME = "gen_ai.tool.name";
export const ATTR_HTTP_RESPONSE_BODY_SIZE = "http.response.body.size";
export const ATTR_MCP_METHOD_NAME = "mcp.method.name";
export const ATTR_VCS_REF_HEAD_REVISION = "vcs.ref.head.revision";

// airway's own keys.
export const ATTR_OUTCOME = "outcome";
export const ATTR_TRPC_TYPE = "trpc.type";

export const ATTR_EDF_BAD_RECORDS = "edf.bad_records";
export const ATTR_EDF_CHECKSUM = "edf.checksum";
export const ATTR_EDF_FORMAT = "edf.format";
export const ATTR_EDF_HEADER_COUNT = "edf.header_count";
export const ATTR_EDF_RECORDS = "edf.records";
export const ATTR_EDF_VERDICT = "edf.verdict";
export const ATTR_EDF_WARNING_COUNT = "edf.warning_count";
export const ATTR_EDF_WARNING_HEADER_DATE = "edf.warning.header_date";
export const ATTR_EDF_WARNING_KIND = "edf.warning.kind";
export const ATTR_EDF_WARNING_STARTDATE = "edf.warning.startdate";

export const ATTR_AIRWAY_ADJUSTED_AHI = "airway.adjusted_ahi";
export const ATTR_AIRWAY_AHI_CHECK = "airway.ahi_check";
export const ATTR_AIRWAY_AHI_COMPUTED_TENTHS = "airway.ahi.computed_tenths";
export const ATTR_AIRWAY_AHI_MACHINE_TENTHS = "airway.ahi.machine_tenths";
export const ATTR_AIRWAY_AUTH_MODE = "airway.auth.mode";
export const ATTR_AIRWAY_CHANNEL = "airway.channel";
export const ATTR_AIRWAY_DERIVED_VERSION = "airway.derived_version";
export const ATTR_AIRWAY_DEVICE_MODEL = "airway.device.model";
export const ATTR_AIRWAY_DEVICE_SERIAL = "airway.device.serial";
export const ATTR_AIRWAY_DISCONNECTIONS = "airway.disconnections";
export const ATTR_AIRWAY_EVENT_COUNT = "airway.event.count";
export const ATTR_AIRWAY_EVENT_FILES = "airway.event_files";
export const ATTR_AIRWAY_EVENT_LABEL = "airway.event.label";
export const ATTR_AIRWAY_EVENTS = "airway.events";
export const ATTR_AIRWAY_EVENTS_EXCLUDED = "airway.events.excluded";
export const ATTR_AIRWAY_FILE_CHECKSUM = "airway.file.checksum";
export const ATTR_AIRWAY_FILE_KIND = "airway.file.kind";
export const ATTR_AIRWAY_FILE_PATH = "airway.file.path";
export const ATTR_AIRWAY_FILES = "airway.files";
export const ATTR_AIRWAY_FILES_READY = "airway.files.ready";
export const ATTR_AIRWAY_FILES_REJECTED = "airway.files.rejected";
export const ATTR_AIRWAY_FILES_UNCHANGED = "airway.files.unchanged";
export const ATTR_AIRWAY_FILES_WAITING = "airway.files.waiting";
export const ATTR_AIRWAY_FINDING_ROWS = "airway.finding.rows";
export const ATTR_AIRWAY_FINDING_SNAPSHOTS = "airway.finding.snapshots";
export const ATTR_AIRWAY_FINDING_TRUNCATED = "airway.finding.truncated";
export const ATTR_AIRWAY_HISTORY_ENTRIES = "airway.history.entries";
export const ATTR_AIRWAY_HISTORY_ROWS = "airway.history.rows";
export const ATTR_AIRWAY_HISTORY_TRUNCATED = "airway.history.truncated";
export const ATTR_AIRWAY_HTTP_RESPONSE_UNCOMPRESSED_SIZE = "airway.http.response.uncompressed_size";
export const ATTR_AIRWAY_INGEST_FILES = "airway.ingest.files";
export const ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED = "airway.ingest.nights_committed";
export const ATTR_AIRWAY_INGEST_NIGHTS_FAILED = "airway.ingest.nights_failed";
export const ATTR_AIRWAY_INGEST_NIGHTS_PLANNED = "airway.ingest.nights_planned";
export const ATTR_AIRWAY_INGEST_NIGHTS_UNUSED = "airway.ingest.nights_unused";
export const ATTR_AIRWAY_INGEST_POLL_OUTCOME = "airway.ingest.poll.outcome";
export const ATTR_AIRWAY_INGEST_ROWS = "airway.ingest.rows";
export const ATTR_AIRWAY_INGEST_STARTUP_DECISION = "airway.ingest.startup.decision";
export const ATTR_AIRWAY_INGEST_STARTUP_REASON = "airway.ingest.startup.reason";
export const ATTR_AIRWAY_INGEST_STEP = "airway.ingest.step";
export const ATTR_AIRWAY_INGEST_WRITE = "airway.ingest.write";
export const ATTR_AIRWAY_LINK_CODE = "airway.link.code";
export const ATTR_AIRWAY_LINK_KIND = "airway.link.kind";
export const ATTR_AIRWAY_NIGHT = "airway.night";
export const ATTR_AIRWAY_NIGHTS = "airway.nights";
export const ATTR_AIRWAY_NOTE_CATEGORY = "airway.note.category";
export const ATTR_AIRWAY_NOTE_ID = "airway.note.id";
export const ATTR_AIRWAY_NOTE_VERSIONS_COUNT = "airway.note.versions_count";
export const ATTR_AIRWAY_NOTES_COUNT = "airway.notes.count";
export const ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED = "airway.notes.migrations_applied";
export const ATTR_AIRWAY_PERCENTILES_SCOPE = "airway.percentiles.scope";
export const ATTR_AIRWAY_QUERY_BREAKDOWNS = "airway.query.breakdowns";
export const ATTR_AIRWAY_QUERY_CALCULATIONS = "airway.query.calculations";
export const ATTR_AIRWAY_QUERY_DATASET = "airway.query.dataset";
export const ATTR_AIRWAY_QUERY_FILTERS = "airway.query.filters";
export const ATTR_AIRWAY_QUERY_GRANULARITY = "airway.query.granularity";
export const ATTR_AIRWAY_QUERY_GROUPS = "airway.query.groups";
export const ATTR_AIRWAY_QUERY_HAVINGS = "airway.query.havings";
export const ATTR_AIRWAY_QUERY_IN_BUCKET = "airway.query.in_bucket";
export const ATTR_AIRWAY_QUERY_NIGHTS = "airway.query.nights";
export const ATTR_AIRWAY_QUERY_ORDERS = "airway.query.orders";
export const ATTR_AIRWAY_QUERY_ROWS = "airway.query.rows";
export const ATTR_AIRWAY_QUERY_SERIES_ROWS = "airway.query.series_rows";
export const ATTR_AIRWAY_QUERY_TRUNCATED = "airway.query.truncated";
export const ATTR_AIRWAY_SEGMENT_WARNING_END = "airway.segment_warning.end";
export const ATTR_AIRWAY_SEGMENT_WARNING_KIND = "airway.segment_warning.kind";
export const ATTR_AIRWAY_SEGMENT_WARNING_START = "airway.segment_warning.start";
export const ATTR_AIRWAY_SEGMENT_WARNINGS = "airway.segment_warnings";
export const ATTR_AIRWAY_SEGMENTS = "airway.segments";
export const ATTR_AIRWAY_SESSIONS = "airway.sessions";
export const ATTR_AIRWAY_SESSIONS_APPROXIMATE = "airway.sessions.approximate";
export const ATTR_AIRWAY_SQL_ROWS = "airway.sql.rows";
export const ATTR_AIRWAY_SQL_TRUNCATED = "airway.sql.truncated";
export const ATTR_AIRWAY_SUMMARY_BUCKETS = "airway.summary.buckets";
export const ATTR_AIRWAY_SUMMARY_CHANGES = "airway.summary.changes";
export const ATTR_AIRWAY_SUMMARY_NIGHTS = "airway.summary.nights";
export const ATTR_AIRWAY_SUMMARY_RECOMPUTED = "airway.summary.recomputed";
export const ATTR_AIRWAY_SUMMARY_STATUS = "airway.summary.status";
export const ATTR_AIRWAY_SUMMARY_STEP = "airway.summary.step";
export const ATTR_AIRWAY_TABLE = "airway.table";
export const ATTR_AIRWAY_WAVEFORM_BYTES_READ = "airway.waveform.bytes_read";
export const ATTR_AIRWAY_WAVEFORM_DISCONNECTIONS = "airway.waveform.disconnections";
export const ATTR_AIRWAY_WAVEFORM_EVENTS = "airway.waveform.events";
export const ATTR_AIRWAY_WAVEFORM_FILES = "airway.waveform.files";
export const ATTR_AIRWAY_WAVEFORM_NIGHT = "airway.waveform.night";
export const ATTR_AIRWAY_WAVEFORM_SESSIONS = "airway.waveform.sessions";
export const ATTR_AIRWAY_WAVEFORM_UNCHANGED = "airway.waveform.unchanged";

// Each function takes the variable last part of a key and returns the key, like the package's
// `ATTR_HTTP_REQUEST_HEADER`.
export const ATTR_AIRWAY_ROWS = (table: string): `airway.rows.${string}` => `airway.rows.${table}`;
export const ATTR_AIRWAY_SKIPPED = (reason: string): `airway.skipped.${string}` =>
  `airway.skipped.${reason}`;
