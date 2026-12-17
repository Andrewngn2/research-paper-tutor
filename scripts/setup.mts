/**
 * `npm run setup` (T0144): gets a fresh clone ready to run.
 *
 *   1. Creates .env.local from .env.example if it does not exist (never overwrites it).
 *   2. Starts the bundled PostgreSQL + pgvector container with Docker and waits until it is healthy, unless
 *      DATABASE_URL points somewhere other than the bundled database (then that database is used as it is).
 *   3. Applies the database migrations (npm run db -- migrate).
 *   4. Runs npm run doctor and says what is left to do.
 *
 * Safe to run again at any time.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeDatabaseUrl } from "./lib/migrations.mts";
import { readSettings } from "./lib/doctor-checks.mts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** The address docker-compose.yml publishes the bundled database on. */
const BUNDLED_DATABASE = "127.0.0.1:54329/hugrpt";

function step(title: string): void {
  console.log(`\n▸ ${title}`);
}

function run(command: string, args: string[]): number {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit" });
  if (result.error) {
    console.error(`  Could not run ${command}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

function hasDocker(): boolean {
  const result = spawnSync("docker", ["compose", "version"], { cwd: ROOT, stdio: "ignore" });
  return !result.error && result.status === 0;
}

function main(): number {
  step("Settings file");
  const envFile = join(ROOT, ".env.local");
  if (existsSync(envFile)) {
    console.log("  .env.local already exists; leaving it as it is.");
  } else {
    copyFileSync(join(ROOT, ".env.example"), envFile);
    console.log("  Created .env.local from .env.example.");
  }

  const settings = readSettings(process.env, ROOT);
  const databaseUrl = settings.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("  DATABASE_URL is empty in .env.local. Set it (see .env.example), then run npm run setup again.");
    return 1;
  }

  step("Database");
  const where = describeDatabaseUrl(databaseUrl);
  if (where === BUNDLED_DATABASE) {
    if (!hasDocker()) {
      console.error([
        "  Docker (with Compose) was not found. Either:",
        "    - install Docker Desktop (https://docs.docker.com/get-docker/), start it, and run npm run setup again, or",
        "    - point DATABASE_URL in .env.local at your own PostgreSQL 16+ that has the pgvector extension.",
      ].join("\n"));
      return 1;
    }
    console.log("  Starting the bundled PostgreSQL + pgvector container (first run downloads the image)...");
    if (run("docker", ["compose", "up", "-d", "--wait", "db"]) !== 0) {
      console.error([
        "  The database container did not start. Check that Docker is running.",
        "  If the message above says port 54329 is already allocated, another program or container uses it: stop it,",
        "  or change the port in docker-compose.yml and DATABASE_URL in .env.local to match.",
      ].join("\n"));
      return 1;
    }
  } else {
    console.log(`  Using your own database at ${where} (DATABASE_URL); Docker is not needed.`);
  }

  step("Migrations");
  if (run(process.execPath, [join(ROOT, "scripts", "db.mts"), "migrate"]) !== 0) return 1;

  step("Checking the setup (npm run doctor)");
  const doctor = run(process.execPath, [join(ROOT, "scripts", "doctor.mts")]);

  const keySet = Boolean(readSettings(process.env, ROOT).GEMINI_API_KEY?.trim());
  console.log("\nNext:");
  if (!keySet) console.log("  1. Paste a Gemini API key after GEMINI_API_KEY= in .env.local (free: https://aistudio.google.com/apikey).");
  console.log(`  ${keySet ? "1" : "2"}. npm run dev, then open http://localhost:3000`);
  // A missing key is expected on a first run; anything else doctor reports is a real problem.
  return doctor === 0 || !keySet ? 0 : 1;
}

process.exitCode = main();
