/**
 * The built-in database: PostgreSQL compiled to WebAssembly (PGlite) running inside the app's own process, with its
 * files in `<DATA_DIR>/db`. It is used whenever `DATABASE_URL` is empty, so a fresh clone needs no database server.
 *
 * Opening it applies pending migrations. Only one process may open the folder at a time, because two PostgreSQL
 * instances writing the same files would corrupt them; `<DATA_DIR>/db.lock` holds the owner's process ID.
 */
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { uptime } from "node:os";
import { join, resolve } from "node:path";
import type { PGlite, PGliteInterface, Transaction } from "@electric-sql/pglite";
import type { DbDriver } from "./db.ts";
import { dataDir } from "./file-store.ts";
import { planMigrations, readMigrationFiles, type AppliedMigration, type MigrationPlan } from "./migrations.ts";

type Environment = Readonly<Record<string, string | undefined>>;
type Queryable = Pick<PGliteInterface, "query" | "exec"> | Transaction;

export class EmbeddedDatabaseBusyError extends Error {
  readonly pid: number;
  constructor(pid: number, lockFile: string) {
    super(`The built-in database is in use by another process (${pid}). Stop the running app first. If nothing is running, delete ${lockFile}.`);
    this.name = "EmbeddedDatabaseBusyError";
    this.pid = pid;
  }
}

export function embeddedDatabaseDir(env: Environment = process.env): string {
  return join(dataDir(env), "db");
}

function defaultMigrationsDir(): string {
  // The hint keeps the bundler from tracing the whole project for this runtime-only path.
  return resolve(/* turbopackIgnore: true */ process.cwd(), "db", "migrations");
}

/** A {@link DbDriver} over one PGlite instance. A nested transaction is a savepoint, as with postgres.js. */
export function pgliteDriver(pg: PGliteInterface): DbDriver {
  return queryableDriver(pg, 0, (work) => pg.transaction(work));
}

function queryableDriver(pg: Queryable, depth: number, transact: (work: (tx: Transaction) => Promise<unknown>) => Promise<unknown>): DbDriver {
  return {
    async query(text, params, options) {
      // A statement that has started always finishes: PGlite runs one at a time and cannot cancel.
      options?.signal?.throwIfAborted();
      const result = await pg.query<Record<string, unknown>>(text, [...params]);
      return { rows: result.rows, count: result.affectedRows ?? result.rows.length };
    },
    async transaction(work) {
      if (depth === 0) {
        return (await transact((tx) => work(queryableDriver(tx, 1, transact)))) as Awaited<ReturnType<typeof work>>;
      }
      const name = `sp_${depth}`;
      await pg.exec(`savepoint ${name}`);
      try {
        const value = await work(queryableDriver(pg, depth + 1, transact));
        await pg.exec(`release savepoint ${name}`);
        return value;
      } catch (error) {
        await pg.exec(`rollback to savepoint ${name}`);
        throw error;
      }
    },
  };
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as { code?: unknown }).code === "EPERM";
  }
}

/** The live process holding the lock, or null when it is free or was left behind by a crash or a reboot. */
export function lockHolder(lockFile: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(lockFile, "utf8"), 10);
    const bootedAt = Date.now() - uptime() * 1000;
    if (!Number.isInteger(pid) || pid <= 0 || statSync(lockFile).mtimeMs < bootedAt) return null;
    return isRunning(pid) ? pid : null;
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return null;
    throw error;
  }
}

/** Takes the lock and returns how to release it. Throws {@link EmbeddedDatabaseBusyError} when a live process has it. */
function takeLock(lockFile: string): () => void {
  const holder = lockHolder(lockFile);
  if (holder !== null) throw new EmbeddedDatabaseBusyError(holder, lockFile);
  try {
    unlinkSync(lockFile);
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") throw error;
  }
  try {
    // "wx": when two processes start together, exactly one creates the file.
    writeFileSync(lockFile, `${process.pid}\n`, { flag: "wx" });
  } catch (error) {
    if ((error as { code?: unknown }).code !== "EEXIST") throw error;
    throw new EmbeddedDatabaseBusyError(lockHolder(lockFile) ?? 0, lockFile);
  }
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    process.off("exit", release);
    try {
      unlinkSync(lockFile);
    } catch {
      // Already gone; the next start treats a leftover lock from a finished process as free.
    }
  };
  process.on("exit", release);
  return release;
}

export type EmbeddedDatabase = {
  pg: PGlite;
  driver: DbDriver;
  /** Migrations this call applied, in order. */
  applied: string[];
  close: () => Promise<void>;
};

export type EmbeddedOptions = {
  env?: Environment;
  migrationsDir?: string;
  /** False opens the database as it is, for `npm run db -- status`. */
  migrate?: boolean;
};

/** Applied and pending migrations of an open database. */
export async function readPlan(pg: PGliteInterface, migrationsDir = defaultMigrationsDir()): Promise<MigrationPlan> {
  const { rows: [{ ledger }] } = await pg.query<{ ledger: string | null }>("select to_regclass('public.schema_migrations')::text as ledger");
  const applied = ledger ? (await pg.query<AppliedMigration>("select name, checksum from public.schema_migrations order by name")).rows : [];
  return planMigrations(readMigrationFiles(migrationsDir), applied);
}

async function migrate(pg: PGliteInterface, migrationsDir: string): Promise<string[]> {
  const plan = await readPlan(pg, migrationsDir);
  if (plan.problems.length) throw new Error(`Refusing to migrate:\n- ${plan.problems.join("\n- ")}`);
  if (!plan.pending.length) return [];
  await pg.exec(`create table if not exists public.schema_migrations (
    name text primary key, checksum text not null, applied_at timestamptz not null default now()
  )`);
  for (const file of plan.pending) {
    await pg.transaction(async (tx) => {
      await tx.exec(file.sql);
      await tx.query("insert into public.schema_migrations (name, checksum) values ($1, $2)", [file.name, file.checksum]);
    });
  }
  return plan.pending.map((file) => file.name);
}

/** Opens (and on first use creates) the built-in database, applies pending migrations, and keeps it locked until closed. */
export async function openEmbeddedDatabase(options: EmbeddedOptions = {}): Promise<EmbeddedDatabase> {
  const env = options.env ?? process.env;
  const dir = embeddedDatabaseDir(env);
  mkdirSync(dir, { recursive: true });
  const release = takeLock(`${dir}.lock`);
  let pg: PGlite | undefined;
  try {
    const [{ PGlite: Database }, { vector }] = await Promise.all([import("@electric-sql/pglite"), import("@electric-sql/pglite-pgvector")]);
    pg = await Database.create({ dataDir: dir, extensions: { vector } });
    const applied = options.migrate === false ? [] : await migrate(pg, options.migrationsDir ?? defaultMigrationsDir());
    await pg.exec("set time zone 'UTC'");
    const open = pg;
    return {
      pg: open,
      driver: pgliteDriver(open),
      applied,
      close: async () => {
        try {
          await open.close();
        } finally {
          release();
        }
      },
    };
  } catch (error) {
    await pg?.close().catch(() => {});
    release();
    throw error;
  }
}

/** Deletes the built-in database's files. Refuses while a running app has them open. */
export async function deleteEmbeddedDatabase(env: Environment = process.env): Promise<void> {
  const dir = embeddedDatabaseDir(env);
  mkdirSync(dir, { recursive: true });
  const release = takeLock(`${dir}.lock`);
  try {
    await rm(dir, { recursive: true, force: true });
  } finally {
    release();
  }
}

/** A driver that opens the database on its first query. A failed open is retried by the next query. */
export function lazyEmbeddedDriver(options: EmbeddedOptions = {}): { driver: DbDriver; close: () => Promise<void> } {
  let opening: Promise<EmbeddedDatabase> | undefined;
  const open = () => {
    opening ??= openEmbeddedDatabase(options).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  };
  return {
    driver: {
      query: async (text, params, queryOptions) => (await open()).driver.query(text, params, queryOptions),
      transaction: async (work) => (await open()).driver.transaction(work),
    },
    close: async () => {
      if (opening) await (await opening).close();
      opening = undefined;
    },
  };
}
