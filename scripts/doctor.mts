/**
 * `npm run doctor` (T0142): checks that this computer can run HUGRPT and says how to fix what it cannot.
 *
 *   npm run doctor            Node version, .env.local, Gemini key set, database, pgvector, migrations, data folder
 *   npm run doctor -- --ai    also sends one tiny request to Gemini to prove the key works (uses one request of quota)
 *
 * Exits 1 when any check fails. Reads settings from the environment and .env.local, like the app.
 */
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { embeddedDatabaseDir, EmbeddedDatabaseBusyError, openEmbeddedDatabase, readPlan } from "../src/lib/embedded-db.ts";
import { describeDatabaseUrl, planMigrations, readMigrationFiles, type AppliedMigration, type MigrationPlan } from "../src/lib/migrations.ts";
import {
  checkDataDir, checkEnvFile, checkGeminiKey, checkNodeVersion, formatResult, readSettings, resolveDataDir, type CheckResult,
} from "./lib/doctor-checks.mts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MIGRATIONS_DIR = fileURLToPath(new URL("../db/migrations/", import.meta.url));
const GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
/** Keep in step with DEFAULT_GEMINI_MODEL in src/lib/gemini.ts. */
const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";

function enginesNode(): string | undefined {
  const parsed: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("engines" in parsed)) return undefined;
  const { engines } = parsed;
  if (typeof engines !== "object" || engines === null || !("node" in engines)) return undefined;
  return typeof engines.node === "string" ? engines.node : undefined;
}

function migrationResult(plan: MigrationPlan): CheckResult {
  const name = "Migrations";
  if (plan.problems.length) {
    return { name, ok: false, detail: plan.problems.join("; "), fix: "Run npm run db -- status to see them; a changed migration file usually means a stale checkout" };
  }
  if (plan.pending.length) return { name, ok: false, detail: `${plan.pending.length} pending`, fix: "Run npm run db -- migrate" };
  return { name, ok: true, detail: `up to date (${plan.applied.length} applied)` };
}

/** The built-in database. A running app owns it, which is a healthy state, so its contents are not checked then. */
async function checkEmbeddedDatabase(settings: Record<string, string | undefined>): Promise<CheckResult[]> {
  const dir = embeddedDatabaseDir({ ...settings, DATA_DIR: resolveDataDir(settings, ROOT) });
  try {
    const database = await openEmbeddedDatabase({ env: { DATA_DIR: resolveDataDir(settings, ROOT) }, migrationsDir: MIGRATIONS_DIR });
    try {
      const { rows: [{ version }] } = await database.pg.query<{ version: string }>("select current_setting('server_version') as version");
      return [
        { name: "Database", ok: true, detail: `built-in PostgreSQL ${version} in ${dir}` },
        migrationResult(await readPlan(database.pg, MIGRATIONS_DIR)),
      ];
    } finally {
      await database.close();
    }
  } catch (error: unknown) {
    if (error instanceof EmbeddedDatabaseBusyError) {
      return [{ name: "Database", ok: true, detail: `built-in, in use by the running app (process ${error.pid})` }];
    }
    const message = error instanceof Error ? error.message : String(error);
    return [{ name: "Database", ok: false, detail: `the built-in database in ${dir} did not open (${message})`, fix: "Check that the folder is writable. npm run db -- reset --yes recreates it, deleting saved papers and progress" }];
  }
}

async function checkDatabase(settings: Record<string, string | undefined>): Promise<CheckResult[]> {
  const url = settings.DATABASE_URL?.trim();
  if (!url) return checkEmbeddedDatabase(settings);
  const where = describeDatabaseUrl(url);
  const sql = postgres(url, { max: 1, connect_timeout: 5, onnotice: () => {} });
  try {
    const [{ version }] = await sql<{ version: string }[]>`select current_setting('server_version') as version`;
    const results: CheckResult[] = [{ name: "Database", ok: true, detail: `PostgreSQL ${version} at ${where}` }];
    const vector = await sql<{ installed: string | null; available: string | null }[]>`
      select (select extversion from pg_extension where extname = 'vector') as installed,
             (select default_version from pg_available_extensions where name = 'vector') as available`;
    const { installed, available } = vector[0];
    results.push(installed
      ? { name: "pgvector", ok: true, detail: `version ${installed}` }
      : available
        ? { name: "pgvector", ok: true, detail: `available (${available}); npm run db -- migrate installs it` }
        : { name: "pgvector", ok: false, detail: "not available on this server", fix: "Empty DATABASE_URL in .env.local to use the built-in database, or install pgvector: https://github.com/pgvector/pgvector#installation" });
    const [{ ledger }] = await sql<{ ledger: string | null }[]>`select to_regclass('public.schema_migrations')::text as ledger`;
    const applied = ledger ? await sql<AppliedMigration[]>`select name, checksum from public.schema_migrations order by name` : [];
    results.push(migrationResult(planMigrations(readMigrationFiles(MIGRATIONS_DIR), applied)));
    return results;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return [{ name: "Database", ok: false, detail: `cannot connect to ${where} (${message})`, fix: "Start that server (docker compose up -d db for the bundled one), or empty DATABASE_URL in .env.local to use the built-in database" }];
  } finally {
    await sql.end({ timeout: 1 });
  }
}

async function checkGeminiCall(settings: Record<string, string | undefined>): Promise<CheckResult> {
  const name = "Gemini request";
  const apiKey = settings.GEMINI_API_KEY?.trim();
  if (!apiKey) return { name, ok: false, detail: "skipped: no key" };
  const model = settings.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  try {
    const response = await fetch(`${GEMINI_API_ROOT}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Reply with exactly OK." }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) return { name, ok: true, detail: `${model} answered` };
    const hint = response.status === 400 || response.status === 403
      ? "Check that the key is correct and the Generative Language API is enabled for it"
      : response.status === 404 ? `Check GEMINI_MODEL; "${model}" was not found`
      : response.status === 429 ? "The key's quota is used up for now; wait and try again"
      : "Try again in a minute";
    return { name, ok: false, detail: `${model} returned HTTP ${response.status}`, fix: hint };
  } catch (error: unknown) {
    return { name, ok: false, detail: `request failed (${error instanceof Error ? error.message : String(error)})`, fix: "Check your internet connection" };
  }
}

async function main(argv: string[]): Promise<number> {
  const settings = readSettings(process.env, ROOT);
  // Setup asks for the key itself once everything else works.
  const setup = argv.includes("--setup");
  const results: CheckResult[] = [
    checkNodeVersion(process.version, enginesNode()),
    checkEnvFile(ROOT),
    ...(setup ? [] : [checkGeminiKey(settings)]),
    checkDataDir(resolveDataDir(settings, ROOT)),
    ...(await checkDatabase(settings)),
  ];
  if (argv.includes("--ai")) results.push(await checkGeminiCall(settings));
  for (const result of results) console.log(formatResult(result));
  const failed = results.filter((result) => !result.ok).length;
  if (failed) console.log(`\n${failed} check${failed === 1 ? "" : "s"} failed.`);
  else if (!setup) console.log("\nAll checks passed. Start the app with npm run dev.");
  return failed ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
