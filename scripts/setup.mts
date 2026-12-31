/**
 * `npm run setup`: gets a fresh clone ready to run.
 *
 *   1. Creates .env.local from .env.example if it does not exist (never overwrites it).
 *   2. Prepares the database. With DATABASE_URL empty that is the built-in one, which needs nothing installed. With
 *      the bundled Docker address it starts that container; any other address is used as it is.
 *   3. Applies the database migrations and runs npm run doctor.
 *   4. In a terminal, asks for the Gemini API key if there is none and saves it in .env.local.
 *
 * Safe to run again at any time.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { describeDatabaseUrl } from "../src/lib/migrations.ts";
import { cleanApiKey, readSettings, resolveDataDir, withEnvValue } from "./lib/doctor-checks.mts";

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

/** Asks for the key and saves it. Returns whether one was saved; Enter skips. */
async function askForKey(envFile: string): Promise<boolean> {
  step("Gemini API key");
  console.log("  Lessons, grading and research answers use Google Gemini. Create a free key at https://aistudio.google.com/apikey");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const answer = (await prompt.question("  Paste it here, or press Enter to add it later: ")).trim();
      if (!answer) return false;
      const key = cleanApiKey(answer);
      if (key) {
        writeFileSync(envFile, withEnvValue(readFileSync(envFile, "utf8"), "GEMINI_API_KEY", key));
        console.log("  Saved in .env.local. It stays on this computer.");
        return true;
      }
      console.log("  That does not look like an API key.");
    }
    return false;
  } finally {
    prompt.close();
  }
}

async function main(): Promise<number> {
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
  step("Database");
  const where = databaseUrl ? describeDatabaseUrl(databaseUrl) : null;
  if (where === null) {
    console.log(`  Using the built-in PostgreSQL. Its files are in ${join(resolveDataDir(settings, ROOT), "db")}.`);
  } else if (where === BUNDLED_DATABASE) {
    if (!hasDocker()) {
      console.error([
        "  Docker (with Compose) was not found. Either:",
        "    - install Docker Desktop (https://docs.docker.com/get-docker/), start it, and run npm run setup again, or",
        "    - empty DATABASE_URL in .env.local to use the built-in database, which needs no Docker.",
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
  const doctor = run(process.execPath, [join(ROOT, "scripts", "doctor.mts"), "--setup"]);
  if (doctor !== 0) return doctor;

  let keySet = Boolean(settings.GEMINI_API_KEY?.trim());
  if (!keySet && process.stdin.isTTY && process.stdout.isTTY) keySet = await askForKey(envFile);
  console.log("\nNext:");
  if (!keySet) console.log("  1. Paste a Gemini API key after GEMINI_API_KEY= in .env.local (free: https://aistudio.google.com/apikey).");
  console.log(`  ${keySet ? "1" : "2"}. npm run dev, then open http://localhost:3000`);
  return 0;
}

process.exitCode = await main();
