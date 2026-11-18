/**
 * A Supabase client whose `rpc()` calls run the real SQL functions of a THROWAWAY evaluation database through
 * `psql` (generalized from T0049's `real-search.mts`): each `rpc/<fn>` request becomes one `psql` call as
 * `service_role` with the same named arguments, typed from `pg_proc`. Only `rpc()` is supported; table reads
 * (`client.from(...)`) fail with 404, so the harness uses the shipped RPC-based stores only.
 *
 * Safety: {@link assertEvalDatabase} refuses any database without the `eval_harness.marker` table that
 * `scripts/eval/local-db.mts up` creates, so the harness never writes to a real project by mistake.
 */
import { execFileSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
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

const FunctionShapeSchema = z.object({
  names: z.array(z.string()).nullable(),
  modes: z.array(z.string()).nullable(),
  types: z.array(z.string()).nullable(),
  retset: z.boolean(),
  composite: z.boolean(),
});
type FunctionShape = { inputs: Array<{ name: string; type: string }>; retset: boolean; composite: boolean };

function describeFunction(target: PgTarget, fn: string): FunctionShape {
  if (!/^[a-z_][a-z0-9_]*$/.test(fn)) throw new Error(`Unexpected function name ${fn}.`);
  const out = psql(target, `select json_agg(json_build_object(
  'names', p.proargnames, 'modes', p.proargmodes::text[],
  'types', (select json_agg(format_type(t, null) order by o) from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality u(t, o)),
  'retset', p.proretset, 'composite', (select ty.typtype = 'c' from pg_type ty where ty.oid = p.prorettype)))
from pg_proc p where p.proname = '${fn}' and p.pronamespace = 'public'::regnamespace;`).trim();
  const rows = z.array(FunctionShapeSchema).nullable().parse(JSON.parse(out || "null"));
  if (!rows || rows.length !== 1) throw new Error(`public.${fn} is missing or overloaded.`);
  const [row] = rows;
  const names = row.names ?? [];
  const types = row.types ?? [];
  const inputs = names.flatMap((name, index) => (!row.modes || ["i", "b", "v"].includes(row.modes[index]) ? [{ name, type: types[index] }] : []));
  return { inputs, retset: row.retset, composite: row.composite };
}

function argumentExpression(name: string, type: string): string {
  const field = `b->'${name}'`;
  if (type.endsWith("[]")) return `case when jsonb_typeof(${field}) = 'array' then array(select jsonb_array_elements_text(${field}))::${type} end`;
  if (type === "jsonb") return `nullif(${field}, 'null'::jsonb)`;
  if (type === "json") return `nullif(${field}, 'null'::jsonb)::json`;
  return `(b->>'${name}')::${type}`;
}

export type RpcClientOptions = {
  /** Functions answered with an empty result instead of running (the retrieval ablations, §12.6 E1/E2). */
  disabled?: ReadonlySet<string>;
  /** Called with each function name, for counting. */
  onCall?: (fn: string) => void;
};

/** The stand-in client (see the module comment). */
export function createRpcClient(target: PgTarget, options: RpcClientOptions = {}): SupabaseClient {
  const shapes = new Map<string, FunctionShape>();
  return createClient("http://eval.invalid", "eval-only", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const path = new URL(request.url).pathname;
        if (!path.startsWith("/rest/v1/rpc/")) return Response.json({ message: `only rpc() is supported (${path})` }, { status: 404 });
        const fn = path.slice("/rest/v1/rpc/".length);
        options.onCall?.(fn);
        if (options.disabled?.has(fn)) return Response.json([]);
        const body: unknown = JSON.parse((await request.text()) || "{}");
        if (typeof body !== "object" || body === null || Array.isArray(body)) return Response.json({ message: "the body must be an object" }, { status: 400 });
        try {
          const shape = shapes.get(fn) ?? describeFunction(target, fn);
          shapes.set(fn, shape);
          const present = new Set(Object.keys(body));
          const call = `public.${fn}(${shape.inputs.filter((arg) => present.has(arg.name)).map((arg) => `${arg.name} => ${argumentExpression(arg.name, arg.type)}`).join(", ")})`;
          const source = `(select ${sqlJson(body)} as b) a`;
          const sql = shape.retset || shape.composite
            ? `select ${shape.retset ? "coalesce(json_agg(r), '[]'::json)" : "to_json(r)"} from ${source}, lateral ${call} r;`
            : `select to_json(${call}) from ${source};`;
          const out = psql(target, `set role service_role;\n${sql}`).trim();
          return new Response(out || "null", { status: 200, headers: { "content-type": "application/json" } });
        } catch (error) {
          const message = error instanceof Error ? error.message.split("\n").find((line) => line.includes("ERROR")) ?? error.message : String(error);
          return Response.json({ code: "P0001", message }, { status: 400 });
        }
      },
    },
  });
}
