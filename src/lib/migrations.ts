/**
 * Pure helpers for the plain-PostgreSQL migration runner (T0136): which files exist, which have run, and what to
 * apply next. `scripts/db.mts` does the database work; this module has no I/O beyond reading the migrations folder
 * and `.env.local`, so it can be tested without a database.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** `0001_baseline.sql`: four digits, an underscore, then lowercase words. The number fixes the order. */
export const MIGRATION_FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;

export type MigrationFile = { name: string; checksum: string; sql: string };
export type AppliedMigration = { name: string; checksum: string };
export type MigrationPlan = { applied: string[]; pending: MigrationFile[]; problems: string[] };

export const checksum = (sql: string): string => createHash("sha256").update(sql).digest("hex");

/** Every migration in `dir`, in number order. Refuses a stray `.sql` name or two files with the same number. */
export function readMigrationFiles(dir: string): MigrationFile[] {
  const sqlNames = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  const seen = new Map<string, string>();
  for (const name of sqlNames) {
    const match = MIGRATION_FILE.exec(name);
    if (!match) throw new Error(`${name} is not named like 0001_description.sql.`);
    const earlier = seen.get(match[1]);
    if (earlier) throw new Error(`${earlier} and ${name} share the number ${match[1]}.`);
    seen.set(match[1], name);
  }
  return sqlNames.map((name) => {
    const sql = readFileSync(join(dir, name), "utf8");
    return { name, checksum: checksum(sql), sql };
  });
}

/**
 * Compares the files with what the database recorded. A recorded migration whose file changed or disappeared is a
 * problem (applied migrations are never edited); a file older than the newest applied one that never ran is too,
 * because applying it out of order could act on a schema it was not written for.
 */
export function planMigrations(files: MigrationFile[], applied: AppliedMigration[]): MigrationPlan {
  const byName = new Map(files.map((file) => [file.name, file]));
  const done = new Map(applied.map((row) => [row.name, row.checksum]));
  const problems: string[] = [];
  for (const row of applied) {
    const file = byName.get(row.name);
    if (!file) problems.push(`${row.name} was applied but its file is missing.`);
    else if (file.checksum !== row.checksum) problems.push(`${row.name} changed after it was applied; add a new migration instead.`);
  }
  const newestApplied = applied.map((row) => row.name).sort().at(-1);
  const pending = files.filter((file) => !done.has(file.name));
  for (const file of pending) {
    if (newestApplied && file.name < newestApplied) problems.push(`${file.name} is older than the applied ${newestApplied} but never ran.`);
  }
  return { applied: files.filter((file) => done.has(file.name)).map((file) => file.name), pending, problems };
}

/**
 * `DATABASE_URL` from the environment, else from `.env.local` in `cwd` (the file Next.js reads), so the scripts
 * and the app agree without a dotenv dependency. Returns undefined when neither sets it.
 */
export function resolveDatabaseUrl(environment: Record<string, string | undefined>, cwd: string): string | undefined {
  if (environment.DATABASE_URL) return environment.DATABASE_URL;
  const file = join(cwd, ".env.local");
  if (!existsSync(file)) return undefined;
  return parseEnv(readFileSync(file, "utf8")).DATABASE_URL || undefined;
}

/** `host:port/database` without the user or password, for messages. */
export function describeDatabaseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}
