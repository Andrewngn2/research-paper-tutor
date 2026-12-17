/**
 * The database's schema, for a local install on plain PostgreSQL with pgvector (T0136).
 *
 *   npm run db -- migrate        apply every db/migrations/*.sql file that has not run yet
 *   npm run db -- status         list applied and pending migrations
 *   npm run db -- reset --yes    DELETE ALL DATA, then migrate from scratch
 *
 * The database comes from DATABASE_URL, or from DATABASE_URL in .env.local. Each migration runs in its own
 * transaction under an advisory lock and is recorded with its checksum in public.schema_migrations.
 */
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { describeDatabaseUrl, planMigrations, readMigrationFiles, resolveDatabaseUrl, type AppliedMigration } from "./lib/migrations.mts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../db/migrations/", import.meta.url));
/** Any fixed number; it only has to differ from other advisory locks the app takes. */
const MIGRATION_LOCK = 7_243_100;
const USAGE = "usage: npm run db -- migrate | status | reset --yes";

type Sql = ReturnType<typeof postgres>;

async function ensureLedger(sql: Sql): Promise<void> {
  await sql`create table if not exists public.schema_migrations (
    name text primary key,
    checksum text not null,
    applied_at timestamptz not null default now()
  )`;
}

async function readLedger(sql: Sql): Promise<AppliedMigration[]> {
  return sql<AppliedMigration[]>`select name, checksum from public.schema_migrations order by name`;
}

async function migrate(sql: Sql): Promise<void> {
  await ensureLedger(sql);
  const plan = planMigrations(readMigrationFiles(MIGRATIONS_DIR), await readLedger(sql));
  if (plan.problems.length) throw new Error(`Refusing to migrate:\n- ${plan.problems.join("\n- ")}`);
  if (!plan.pending.length) {
    console.log(`Up to date (${plan.applied.length} applied).`);
    return;
  }
  for (const file of plan.pending) {
    const ran = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK})`;
      const already = await tx`select 1 from public.schema_migrations where name = ${file.name}`;
      if (already.length) return false;
      await tx.unsafe(file.sql).simple();
      await tx`insert into public.schema_migrations (name, checksum) values (${file.name}, ${file.checksum})`;
      return true;
    });
    console.log(ran ? `applied ${file.name}` : `skipped ${file.name} (applied by another process)`);
  }
}

async function status(sql: Sql): Promise<void> {
  await ensureLedger(sql);
  const plan = planMigrations(readMigrationFiles(MIGRATIONS_DIR), await readLedger(sql));
  for (const name of plan.applied) console.log(`applied  ${name}`);
  for (const file of plan.pending) console.log(`pending  ${file.name}`);
  for (const problem of plan.problems) console.log(`problem  ${problem}`);
  if (plan.problems.length) process.exitCode = 1;
}

/** Drops everything this app's migrations create, then migrates. */
async function reset(sql: Sql): Promise<void> {
  await sql.unsafe("drop schema if exists public cascade; drop schema if exists extensions cascade; create schema public;").simple();
  await migrate(sql);
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || !["migrate", "status", "reset"].includes(command)) {
    console.error(USAGE);
    return 2;
  }
  if (command === "reset" && !rest.includes("--yes")) {
    console.error("reset deletes every table and all data in the database. Run it again with --yes to continue.");
    return 2;
  }
  const url = resolveDatabaseUrl(process.env, process.cwd());
  if (!url) {
    console.error("DATABASE_URL is not set. Copy .env.example to .env.local (it has the docker compose URL), or export DATABASE_URL.");
    return 2;
  }
  console.log(`database: ${describeDatabaseUrl(url)}`);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    if (command === "migrate") await migrate(sql);
    else if (command === "status") await status(sql);
    else await reset(sql);
    return Number(process.exitCode ?? 0);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
