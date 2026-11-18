/**
 * The THROWAWAY PostgreSQL database the T0054 harness evaluates against (local only; never a Supabase project).
 *
 *   node scripts/eval/local-db.mts up       # create (first time) and start; applies every migration
 *   node scripts/eval/local-db.mts reset    # drop and recreate the database (after a new migration)
 *   node scripts/eval/local-db.mts status
 *   node scripts/eval/local-db.mts down     # stop and delete .eval-cache/pg/
 *
 * Needs PostgreSQL 18 binaries on PATH (Homebrew `postgresql@18`, as T0042–T0051 used). The cluster lives in
 * `.eval-cache/pg/` (gitignored), listens on localhost:55454 (`--port`) over TCP only with trust authentication, and
 * gets the same Supabase stand-ins the earlier tickets verified with: docs/verification/T0042/local-stubs.sql,
 * docs/verification/T0048/local-vector-stub.sql, a stub `pg_cron` (scripts/eval/db/stub-pg-cron/) and, unless real
 * pgvector is installed (it is found first through `$system`), the T0049 stub `vector` with its SQL `<=>` operator.
 * The stub orders by exact cosine distance like pgvector (up to float detail) but is slow; it is fine for metrics
 * and meaningless for latency. Finally it creates `eval_harness.marker`, which every harness script checks.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { CACHE_DIR, REPO_ROOT, UsageError, parseArgs, runMain } from "./lib/common.ts";
import { DEFAULT_EVAL_DATABASE, DEFAULT_EVAL_PORT, psql, type PgTarget } from "./lib/pg-rpc.ts";

const PG_DIR = `${CACHE_DIR}pg/`;
const DATA_DIR = `${PG_DIR}data`;
const EXT_DIR = `${PG_DIR}ext`;
const LOG_FILE = `${PG_DIR}postgres.log`;

/** `LC_ALL=C`: PostgreSQL on macOS refuses to start ("postmaster became multithreaded") without a valid locale. */
const run = (command: string, args: string[]) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } });

function running(): boolean {
  if (!existsSync(DATA_DIR)) return false;
  try {
    run("pg_ctl", ["-D", DATA_DIR, "status"]);
    return true;
  } catch {
    return false;
  }
}

function installStubs(): void {
  mkdirSync(`${EXT_DIR}/extension`, { recursive: true });
  const sources = [`${REPO_ROOT}scripts/eval/db/stub-pg-cron/`, `${REPO_ROOT}docs/verification/T0049/stub-vector/`];
  for (const source of sources) for (const file of readdirSync(source)) copyFileSync(`${source}${file}`, `${EXT_DIR}/extension/${file}`);
}

function applySchema(target: PgTarget): void {
  const files = [
    `${REPO_ROOT}docs/verification/T0042/local-stubs.sql`,
    `${REPO_ROOT}docs/verification/T0048/local-vector-stub.sql`,
    ...readdirSync(`${REPO_ROOT}supabase/migrations`).filter((name) => name.endsWith(".sql")).sort().map((name) => `${REPO_ROOT}supabase/migrations/${name}`),
  ];
  for (const file of files) {
    run("psql", ["-X", "-q", "-1", "-v", "ON_ERROR_STOP=1", "-h", target.host, "-p", target.port, "-U", target.user, "-d", target.database, "-f", file]);
  }
  psql(target, `create schema eval_harness;
create table eval_harness.marker (purpose text primary key, created_at timestamptz not null default now());
insert into eval_harness.marker (purpose) values ('t0054-eval');
-- Which corpus and embedder the indexed papers were built with (scripts/eval/lib/ingest.ts).
create table eval_harness.corpus_state (id boolean primary key default true check (id), fingerprint text not null, papers jsonb not null, updated_at timestamptz not null default now());`);
  console.log(`applied ${files.length} files (2 local stand-ins + ${files.length - 2} migrations) and the eval_harness marker`);
}

function createDatabase(target: PgTarget): void {
  const admin = { ...target, database: "postgres" };
  psql(admin, `create database ${target.database};`);
  applySchema(target);
}

await runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { port: "value", help: "flag" });
  const command = args.positional[0];
  const port = args.values.get("port") ?? DEFAULT_EVAL_PORT;
  if (!/^\d{4,5}$/.test(port)) throw new UsageError("--port must be a TCP port.");
  const target: PgTarget = { host: "localhost", port, user: "postgres", database: DEFAULT_EVAL_DATABASE };
  if (args.flags.has("help") || !command) {
    console.log("usage: local-db.mts up | reset | status | down [--port 55454]");
    return command ? 0 : 2;
  }
  if (command === "up") {
    const fresh = !existsSync(DATA_DIR);
    if (fresh) {
      mkdirSync(PG_DIR, { recursive: true });
      run("initdb", ["-D", DATA_DIR, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"]);
    }
    installStubs();
    if (!running()) {
      run("pg_ctl", ["-D", DATA_DIR, "-l", LOG_FILE, "-w", "-o", `-p ${port} -c listen_addresses=localhost -c unix_socket_directories='' -c extension_control_path='$system:${EXT_DIR}'`, "start"]);
    }
    const exists = psql({ ...target, database: "postgres" }, `select count(*) from pg_database where datname = '${target.database}';`).trim() === "1";
    if (!exists) createDatabase(target);
    console.log(`eval database ready: PGHOST=localhost PGPORT=${port} PGUSER=postgres PGDATABASE=${target.database} (the harness uses these by default)`);
    return 0;
  }
  if (command === "reset") {
    if (!running()) throw new UsageError("The eval database is not running; run `up` first.");
    psql({ ...target, database: "postgres" }, `drop database if exists ${target.database} with (force);`);
    createDatabase(target);
    return 0;
  }
  if (command === "status") {
    console.log(running() ? `running (${DATA_DIR})` : existsSync(DATA_DIR) ? "stopped" : "not created");
    return 0;
  }
  if (command === "down") {
    if (running()) run("pg_ctl", ["-D", DATA_DIR, "-m", "fast", "-w", "stop"]);
    rmSync(PG_DIR, { recursive: true, force: true });
    console.log("stopped and deleted .eval-cache/pg/");
    return 0;
  }
  throw new UsageError(`Unknown command ${command}.`);
});
