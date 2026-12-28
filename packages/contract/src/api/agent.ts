import { z } from "zod";

/** An agent result has at most this many rows. */
export const AGENT_ROW_LIMIT = 200;
/** An agent result's text is at most this many characters long, including the links. */
export const AGENT_CHARACTER_LIMIT = 25_000;
/** Tells the agent how to get the rows that a cut result left out. */
export const AGENT_HINT =
  "The result was cut short. Aggregate, filter, or narrow the night range to get all of it.";

const cell = z.union([z.number(), z.string(), z.boolean(), z.null()]);
export type AgentCell = z.infer<typeof cell>;

const table = {
  columns: z.array(z.string()),
  /**
   * Each row is an array of cells in column order. Naming the columns once makes the text about
   * 40% shorter than repeating the names in every row.
   */
  rows: z.array(z.array(cell)),
  /** Maps each calculation's column name to its value over every matched row. Only `run_query` sets it. */
  totals: z.record(z.string(), cell).optional(),
  /** Opens the query in the explorer, or the summary on the trends page. */
  link: z.string().optional(),
  /** Opens a recorded query. Only the result of a recorded query includes it. */
  short_link: z.string().optional(),
};

/**
 * Describes the compact JSON text that a query tool returns to an agent. Only a cut result has a
 * hint.
 */
export const agentResult = z.discriminatedUnion("truncated", [
  z.strictObject({ ...table, truncated: z.literal(false) }),
  z.strictObject({ ...table, truncated: z.literal(true), hint: z.string() }),
]);
export type AgentResult = z.infer<typeof agentResult>;

type Capped<Row> =
  | { rows: Row[]; truncated: false }
  | { rows: Row[]; truncated: true; hint: string };

/**
 * Cuts rows down to what fits in one agent result. Keeps rows from the start until it reaches
 * `AGENT_ROW_LIMIT` rows or `budget` characters. It counts the length of each row's JSON, plus 1
 * for the comma before every row after the first. It keeps or drops each row whole.
 *
 * `budget` is the number of characters left for rows after the caller subtracts the rest of the
 * result: the column names, the links, and `AGENT_HINT`. Subtract the hint's length even when all
 * the rows might fit, because a cut result includes the hint.
 */
export function capForAgent<Row extends readonly AgentCell[]>(
  rows: readonly Row[],
  budget: number,
): Capped<Row> {
  let used = 0;
  const fits = rows.slice(0, AGENT_ROW_LIMIT).findIndex((row, index) => {
    used += JSON.stringify(row).length + (index === 0 ? 0 : 1);

    return used > budget;
  });
  const kept = fits === -1 ? rows.slice(0, AGENT_ROW_LIMIT) : rows.slice(0, fits);

  return kept.length === rows.length
    ? { rows: kept, truncated: false }
    : { rows: kept, truncated: true, hint: AGENT_HINT };
}

// `firstNight` becomes `first_night`.
type SnakeCase<Key extends string> = Key extends `${infer Head}${infer Tail}`
  ? `${Head extends Lowercase<Head> ? Head : `_${Lowercase<Head>}`}${SnakeCase<Tail>}`
  : Key;

const toSnakeCase = (key: string): string =>
  key.replaceAll(/[A-Z]/gv, (letter) => `_${letter.toLowerCase()}`);

// The keys of the fields that take a Temporal value. An agent sends JSON, so `fields` must give
// each of these a string parser.
type TemporalKeys<Shape extends z.ZodRawShape> = {
  [Key in keyof Shape]: [
    Extract<z.input<Shape[Key]>, Temporal.PlainDate | Temporal.Instant>,
  ] extends [never]
    ? never
    : Key;
}[keyof Shape];

type AgentFields<Shape extends z.ZodRawShape> = Record<TemporalKeys<Shape>, z.ZodType> &
  Partial<Record<Exclude<keyof Shape, TemporalKeys<Shape>>, z.ZodType>>;

type AgentShape<Shape extends z.ZodRawShape, Fields> = {
  [Key in keyof Shape & string as SnakeCase<Key>]: Key extends keyof Fields
    ? Extract<Fields[Key], z.ZodType>
    : Shape[Key];
};

/**
 * The type of the schema that `createAgentInput` returns. It takes snake_case arguments and outputs
 * `z.output<Schema>`.
 */
type AgentInput<Schema extends z.ZodObject, Fields> = z.ZodType<
  z.output<Schema>,
  z.input<z.ZodObject<AgentShape<Schema["shape"], Fields>, z.core.$strict>>
>;

/**
 * Builds an MCP tool's input from the contract schema of the matching procedure. The tool's
 * arguments have snake_case names, and the procedure's fields have camelCase names.
 *
 * `fields` holds replacement schemas, keyed by the contract's camelCase names. It must replace each
 * field that takes a Temporal value, usually with `PlainDateString` or `InstantString`. Use the
 * replacements to add the descriptions that agents read.
 *
 * The returned schema parses the snake_case arguments, renames them to camelCase, and parses the
 * result with `schema`. The tool runs the same checks as the procedure, and its handler gets the
 * procedure's input type.
 */
export function createAgentInput<
  Schema extends z.ZodObject,
  Fields extends AgentFields<Schema["shape"]>,
>(
  schema: Schema,
  // `never` rejects a key that isn't in the schema. `createAgentInput` would ignore a misspelled
  // key and lose its replacement without an error.
  fields: Fields & Record<Exclude<keyof Fields, keyof Schema["shape"]>, never>,
): AgentInput<Schema, Fields> {
  const target: z.ZodObject = schema;
  const replaced: Partial<Record<string, z.ZodType>> = fields;
  const keys = Object.keys(target.shape);
  const shape = Object.fromEntries(
    keys.map((key) => [toSnakeCase(key), replaced[key] ?? target.shape[key]]),
  );

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the shape above follows AgentShape, and `target` is `schema`
  return z
    .strictObject(shape)
    .transform((args: Record<string, unknown>) =>
      Object.fromEntries(
        keys.filter((key) => toSnakeCase(key) in args).map((key) => [key, args[toSnakeCase(key)]]),
      ),
    )
    .pipe(target) as unknown as AgentInput<Schema, Fields>;
}
