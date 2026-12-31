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
import { describeDatabaseUrl, planMigrations, readMigrationFiles, type AppliedMigration } from "./lib/migrations.mts";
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

async function checkDatabase(url: string | undefined): Promise<CheckResult[]> {
  if (!url) {
    return [{ name: "Database", ok: false, detail: "DATABASE_URL is not set", fix: "Run npm run setup, or set DATABASE_URL in .env.local" }];
  }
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
        : { name: "pgvector", ok: false, detail: "not available on this server", fix: "Use the bundled database (docker compose up -d db) or install pgvector: https://github.com/pgvector/pgvector#installation" });
    const [{ ledger }] = await sql<{ ledger: string | null }[]>`select to_regclass('public.schema_migrations')::text as ledger`;
    const applied = ledger ? await sql<AppliedMigration[]>`select name, checksum from public.schema_migrations order by name` : [];
    const plan = planMigrations(readMigrationFiles(MIGRATIONS_DIR), applied);
    if (plan.problems.length) {
      results.push({ name: "Migrations", ok: false, detail: plan.problems.join("; "), fix: "Run npm run db -- status to see them; a changed migration file usually means a stale checkout" });
    } else if (plan.pending.length) {
      results.push({ name: "Migrations", ok: false, detail: `${plan.pending.length} pending`, fix: "Run npm run db -- migrate" });
    } else {
      results.push({ name: "Migrations", ok: true, detail: `up to date (${plan.applied.length} applied)` });
    }
    return results;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return [{ name: "Database", ok: false, detail: `cannot connect to ${where} (${message})`, fix: "Start it with docker compose up -d db, or check DATABASE_URL in .env.local" }];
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
  // Setup prompts for the key after the local installation succeeds.
  const setup = argv.includes("--setup");
  const results: CheckResult[] = [
    checkNodeVersion(process.version, enginesNode()),
    checkEnvFile(ROOT),
    ...(setup ? [] : [checkGeminiKey(settings)]),
    ...(await checkDatabase(settings.DATABASE_URL?.trim() || undefined)),
    checkDataDir(resolveDataDir(settings, ROOT)),
  ];
  if (argv.includes("--ai")) results.push(await checkGeminiCall(settings));
  for (const result of results) console.log(formatResult(result));
  const failed = results.filter((result) => !result.ok).length;
  if (failed) console.log(`\n${failed} check${failed === 1 ? "" : "s"} failed.`);
  else if (!setup) console.log("\nAll checks passed. Start the app with npm run dev.");
  return failed ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
