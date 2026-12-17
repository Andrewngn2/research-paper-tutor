/**
 * The THROWAWAY evaluation database: the app's {@link Db} (postgres.js) pointed at it, so the harness runs the shipped
 * stores and SQL functions unchanged (T0138, replacing the `psql`-backed stand-in Supabase client), plus `psql` for the
 * harness's own setup SQL.
 *
 * Safety: {@link assertEvalDatabase} refuses any database without the `eval_harness.marker` table that
 * `scripts/eval/local-db.mts up` creates, so the harness never writes to a real project by mistake.
 */
import { execFileSync } from "node:child_process";
import { createPostgresDb, type Db } from "../../../src/lib/db.ts";
import { UsageError } from "./common.ts";

export type PgTarget = { host: string; port: string; user: string; database: string };

export const DEFAULT_EVAL_PORT = "55454";
export const DEFAULT_EVAL_DATABASE = "t0054_eval";

/** The evaluation database: `PG*` variables when set, else the `local-db.mts` defaults. */
export function pgTargetFromEnv(environment: Record<string, string | undefined> = process.env): PgTarget {
  return {
    host: environment.PGHOST || "localhost",
    port: environment.PGPORT || DEFAULT_EVAL_PORT,
    user: environment.PGUSER || "postgres",
    database: environment.PGDATABASE || DEFAULT_EVAL_DATABASE,
  };
}

export function psql(target: PgTarget, sql: string): string {
  return execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-h", target.host, "-p", target.port, "-U", target.user, "-d", target.database], {
    input: sql, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "" },
  });
}

const TAG = "$t54$";
/** A dollar-quoted SQL literal; refuses text containing the tag. */
export function sqlText(value: string): string {
  if (value.includes(TAG)) throw new Error("Text contains the dollar-quote tag.");
  return `${TAG}${value}${TAG}`;
}
export const sqlJson = (value: unknown) => `${sqlText(JSON.stringify(value))}::jsonb`;

export class NotEvalDatabaseError extends UsageError {
  constructor(target: PgTarget) {
    super(`${target.host}:${target.port}/${target.database} is not a T0054 evaluation database (no eval_harness.marker). Run: node scripts/eval/local-db.mts up`);
    this.name = "NotEvalDatabaseError";
  }
}

export function assertEvalDatabase(target: PgTarget): void {
  let out: string;
  try {
    out = psql(target, "select count(*) from eval_harness.marker where purpose = 't0054-eval';").trim();
  } catch {
    throw new NotEvalDatabaseError(target);
  }
  if (out !== "1") throw new NotEvalDatabaseError(target);
}

/** The postgres.js URL of the evaluation database (password from `PGPASSWORD`, as `psql` uses it). */
export function evalDatabaseUrl(target: PgTarget, password: string = process.env.PGPASSWORD ?? ""): string {
  const credentials = password === "" ? encodeURIComponent(target.user) : `${encodeURIComponent(target.user)}:${encodeURIComponent(password)}`;
  return `postgres://${credentials}@${target.host}:${target.port}/${encodeURIComponent(target.database)}`;
}

export type EvalDbOptions = {
  /** Functions answered with an empty result instead of running (the retrieval ablations, §12.6 E1/E2). */
  disabled?: ReadonlySet<string>;
  /** Called with each function name, for counting. */
  onCall?: (fn: string) => void;
};

/** `db` with its `rpc()` calls counted, and the `disabled` functions answering `[]` without running. */
export function instrumentEvalDb(db: Db, options: EvalDbOptions = {}): Db {
  return {
    rows: db.rows,
    execute: db.execute,
    transaction: db.transaction,
    rpc: async (fn, args, queryOptions) => {
      options.onCall?.(fn);
      if (options.disabled?.has(fn)) return { data: [], error: null };
      return db.rpc(fn, args, queryOptions);
    },
  };
}

/** A {@link Db} over the evaluation database; call `end()` when the run is done. */
export function connectEvalDb(target: PgTarget): { db: Db; end: () => Promise<void> } {
  return createPostgresDb(evalDatabaseUrl(target), { max: 4 });
}
