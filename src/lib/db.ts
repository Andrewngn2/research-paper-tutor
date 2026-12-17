/**
 * The app's PostgreSQL access (T0137): one small interface over a driver, used by every store.
 *
 * Results keep the shapes the Supabase Data API returned, so the stores' Zod schemas apply unchanged: rows come back as
 * JSON objects built by PostgreSQL itself (`to_json`), with timestamps as ISO strings, and every call answers
 * `{ data, error }` where `error` has PostgREST's fields (`code`, `message`, `details`, `hint`). SQL is always
 * parameterized (`$1`, `$2`, ...); values are never spliced into the text.
 *
 * The app uses {@link getDb} (postgres.js, `DATABASE_URL`); tests build a {@link Db} over PGlite with {@link createDb}.
 */
import postgres, { type Sql, type TransactionSql } from "postgres";

export type DbError = { code: string; message: string; details: string | null; hint: string | null };
export type DbResult<T> = { data: T; error: null } | { data: null; error: DbError };
export type DbParam = string | number | boolean | null | undefined | Date | readonly unknown[] | Record<string, unknown>;
export type QueryOptions = { signal?: AbortSignal };

export interface Db {
  /** Rows of a `select`, or of an `insert`/`update`/`delete` with `returning`, as JSON objects in result order. */
  rows(text: string, params?: readonly DbParam[], options?: QueryOptions): Promise<DbResult<unknown[]>>;
  /** A statement without `returning`; answers how many rows it touched. */
  execute(text: string, params?: readonly DbParam[], options?: QueryOptions): Promise<DbResult<{ count: number }>>;
  /**
   * Calls `public.<fn>` with named arguments, like the Data API's `rpc()`: a set-returning function answers an array
   * of rows, a composite one an object, any other its JSON value (`null` for void). Omitted arguments take defaults.
   */
  rpc(fn: string, args?: Readonly<Record<string, unknown>>, options?: QueryOptions): Promise<DbResult<unknown>>;
  /** Runs `work` in one transaction; it commits when `work` resolves and rolls back when it throws. */
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
}

/** What {@link createDb} needs from a driver: positional-parameter queries and a transaction. */
export interface DbDriver {
  query(text: string, params: readonly (string | number | boolean | null)[], options?: QueryOptions): Promise<{ rows: Record<string, unknown>[]; count: number }>;
  transaction<T>(work: (driver: DbDriver) => Promise<T>): Promise<T>;
}

export class DbConfigError extends Error {
  constructor() {
    super("DATABASE_URL is not set.");
    this.name = "DbConfigError";
  }
}

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/** A request this module refuses before it reaches PostgreSQL; `code` mirrors PostgREST's for a missing function. */
class DbRequestError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DbRequestError";
    this.code = code;
  }
}

/** A PostgreSQL array literal, quoting every element, so `$1::uuid[]` or `$1::text[]` reads it. */
function arrayLiteral(values: readonly unknown[]): string {
  const element = (value: unknown): string => {
    if (value === null || value === undefined) return "NULL";
    if (Array.isArray(value)) return arrayLiteral(value);
    const text = value instanceof Date ? value.toISOString() : String(value);
    return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  };
  return `{${values.map(element).join(",")}}`;
}

/**
 * A value for a `::jsonb` (or `::json`) parameter. Always wrap JSON values with this: a bare JS array would otherwise be
 * sent as a PostgreSQL array literal (for `::text[]`/`::uuid[]` parameters), which is not JSON.
 */
export function asJson(value: unknown): string {
  return JSON.stringify(value);
}

/** Every parameter crosses as text, a number, a boolean or null, so both drivers treat it the same way. */
export function toParam(value: DbParam): string | number | boolean | null {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return arrayLiteral(value);
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

export function toDbError(error: unknown): DbError {
  if (typeof error === "object" && error !== null) {
    const fields = error as Record<string, unknown>;
    const text = (key: string) => (typeof fields[key] === "string" && fields[key] !== "" ? (fields[key] as string) : null);
    return {
      code: text("code") ?? "DB_ERROR",
      message: text("message") ?? "The database request failed.",
      details: text("detail") ?? text("details"),
      hint: text("hint"),
    };
  }
  return { code: "DB_ERROR", message: String(error), details: null, hint: null };
}

type FunctionShape = { inputs: Map<string, string>; retset: boolean; composite: boolean };

/** How to read one named argument of type `type` out of the JSON argument object `a.b`. */
function argumentExpression(name: string, type: string): string {
  const field = `a.b->'${name}'`;
  if (type.endsWith("[]")) return `case when jsonb_typeof(${field}) = 'array' then array(select jsonb_array_elements_text(${field}))::${type} end`;
  if (type === "jsonb") return `nullif(${field}, 'null'::jsonb)`;
  if (type === "json") return `nullif(${field}, 'null'::jsonb)::json`;
  return `(a.b->>'${name}')::${type}`;
}

const DESCRIBE_FUNCTION = `select p.proargnames as names, p.proargmodes::text[] as modes,
  (select coalesce(json_agg(format_type(t, null) order by o), '[]'::json)
     from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality u(t, o)) as types,
  p.proretset as retset, (select ty.typtype = 'c' from pg_type ty where ty.oid = p.prorettype) as composite
from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`;

/** Results are selected as JSON text, so every driver hands back the same string and it is parsed exactly once. */
function parseJsonText(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new DbRequestError("DB_ERROR", "Expected JSON text from the database.");
  return JSON.parse(value);
}

/** Builds the {@link Db} interface over a driver. Function shapes are looked up once per instance. */
export function createDb(driver: DbDriver, shapes: Map<string, FunctionShape> = new Map()): Db {
  async function run<T>(attempt: () => Promise<T>): Promise<DbResult<T>> {
    try {
      return { data: await attempt(), error: null };
    } catch (error) {
      return { data: null, error: toDbError(error) };
    }
  }

  async function describe(fn: string): Promise<FunctionShape> {
    const known = shapes.get(fn);
    if (known) return known;
    const { rows } = await driver.query(DESCRIBE_FUNCTION, [fn]);
    if (rows.length !== 1) throw new DbRequestError("PGRST202", `public.${fn} is missing or overloaded.`);
    const row = rows[0];
    const names = (row.names as string[] | null) ?? [];
    const modes = row.modes as string[] | null;
    const types = (typeof row.types === "string" ? JSON.parse(row.types) : row.types) as string[];
    const inputs = new Map<string, string>();
    names.forEach((name, index) => {
      if (!modes || ["i", "b", "v"].includes(modes[index])) inputs.set(name, types[index]);
    });
    const shape = { inputs, retset: Boolean(row.retset), composite: Boolean(row.composite) };
    shapes.set(fn, shape);
    return shape;
  }

  const db: Db = {
    rows: (text, params = [], options) => run(async () => {
      const { rows } = await driver.query(`with q as (${text}) select coalesce(json_agg(q), '[]'::json)::text as rows from q`, params.map(toParam), options);
      return parseJsonText(rows[0]?.rows) as unknown[];
    }),
    execute: (text, params = [], options) => run(async () => ({ count: (await driver.query(text, params.map(toParam), options)).count })),
    rpc: (fn, args = {}, options) => run(async () => {
      if (!IDENTIFIER.test(fn)) throw new DbRequestError("PGRST202", `Unexpected function name ${fn}.`);
      const shape = await describe(fn);
      const present = Object.keys(args).filter((name) => args[name] !== undefined);
      const unknown = present.find((name) => !shape.inputs.has(name));
      if (unknown) throw new DbRequestError("PGRST202", `public.${fn} has no argument ${unknown}.`);
      const call = `public.${fn}(${present.map((name) => `${name} => ${argumentExpression(name, shape.inputs.get(name) as string)}`).join(", ")})`;
      const source = `(select $1::jsonb as b) a`;
      const text = shape.retset || shape.composite
        ? `select ${shape.retset ? "coalesce(json_agg(r), '[]'::json)" : "to_json(r)"}::text as result from ${source}, lateral ${call} r`
        : `select to_json(${call})::text as result from ${source}`;
      const { rows } = await driver.query(text, [JSON.stringify(args)], options);
      return parseJsonText(rows[0]?.result);
    }),
    transaction: (work) => driver.transaction((inner) => work(createDb(inner, shapes))),
  };
  return db;
}

type PostgresQueryable = Sql | TransactionSql;

async function postgresQuery(sql: PostgresQueryable, text: string, params: readonly (string | number | boolean | null)[], options?: QueryOptions) {
  const pending = sql.unsafe(text, [...params]);
  if (options?.signal) pending.signal(options.signal);
  const result = await pending;
  return { rows: [...result] as Record<string, unknown>[], count: result.count ?? 0 };
}

/** Inside a transaction `begin` opens a savepoint, so a nested `transaction()` rolls back only its own work. */
function transactionDriver(tx: TransactionSql): DbDriver {
  return {
    query: (text, params, options) => postgresQuery(tx, text, params, options),
    transaction: async (work) => (await tx.begin((inner) => work(transactionDriver(inner)))) as Awaited<ReturnType<typeof work>>,
  };
}

function poolDriver(sql: Sql): DbDriver {
  return {
    query: (text, params, options) => postgresQuery(sql, text, params, options),
    transaction: async (work) => (await sql.begin((tx) => work(transactionDriver(tx)))) as Awaited<ReturnType<typeof work>>,
  };
}

/**
 * postgres.js JSON-encodes every parameter the server types as json or jsonb. This layer already sends JSON as text
 * (`asJson`, the rpc argument object), so encoding it again would turn `{"a":1}` into the JSON string `"{\"a\":1}"`
 * and every rpc argument would read as null. Strings pass through; anything else is encoded once. Results are
 * selected as text, so the parser is never used on them.
 */
export const POSTGRES_JSON_TYPE = {
  to: 114,
  from: [114, 3802],
  serialize: (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value)),
  parse: (text: string): unknown => JSON.parse(text),
};

/** A {@link Db} over postgres.js for `url`, in UTC like the Data API answered. */
export function createPostgresDb(url: string, options: { max?: number } = {}): { db: Db; end: () => Promise<void> } {
  const sql = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
    connection: { TimeZone: "UTC" },
    types: { json: POSTGRES_JSON_TYPE },
  });
  return { db: createDb(poolDriver(sql)), end: () => sql.end({ timeout: 5 }) };
}

const GLOBAL_KEY = Symbol.for("hugrpt.db");
type GlobalWithDb = typeof globalThis & { [GLOBAL_KEY]?: Db };

/** Replaces the app's database (tests, scripts); `null` makes the next {@link getDb} connect from `DATABASE_URL` again. */
export function setDb(db: Db | null): void {
  const store = globalThis as GlobalWithDb;
  if (db) store[GLOBAL_KEY] = db;
  else delete store[GLOBAL_KEY];
}

/** The app's database, created on first use from `DATABASE_URL` and kept across dev-server reloads. */
export function getDb(env: Readonly<Record<string, string | undefined>> = process.env): Db {
  const store = globalThis as GlobalWithDb;
  const existing = store[GLOBAL_KEY];
  if (existing) return existing;
  const url = env["DATABASE_URL"];
  if (!url) throw new DbConfigError();
  const { db } = createPostgresDb(url);
  store[GLOBAL_KEY] = db;
  return db;
}
