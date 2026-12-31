/**
 * Checks behind `npm run doctor` (T0142) that need no database or network, kept apart so they are unit-tested.
 */
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

export type CheckResult = { name: string; ok: boolean; detail: string; fix?: string };

/** `.env.local` merged under the process environment (a variable set in the shell wins, as in Next.js). */
export function readSettings(environment: Record<string, string | undefined>, cwd: string): Record<string, string | undefined> {
  const file = join(cwd, ".env.local");
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return { ...fromFile, ...environment };
}

/** `.env` text with `key` set to `value`: its first `KEY=` line is replaced, or a line is added at the end. */
export function withEnvValue(text: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, "m");
  if (pattern.test(text)) return text.replace(pattern, () => line);
  return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`;
}

/** A pasted API key without surrounding spaces or quotes, or null when it cannot be one. */
export function cleanApiKey(input: string): string | null {
  const key = input.trim().replace(/^(["'])(.*)\1$/, "$2");
  return /^[A-Za-z0-9_.-]{20,200}$/.test(key) ? key : null;
}

/** The running Node against the `engines.node` majors in package.json, for example "^24.0.0 || ^26.0.0". */
export function checkNodeVersion(version: string, enginesNode: string | undefined): CheckResult {
  const name = "Node.js version";
  const supported = [...(enginesNode ?? "").matchAll(/\^(\d+)/g)].map((match) => match[1]);
  const major = version.replace(/^v/, "").split(".")[0];
  if (supported.length === 0) return { name, ok: true, detail: `${version} (package.json names no version)` };
  if (supported.includes(major)) return { name, ok: true, detail: version };
  return { name, ok: false, detail: `${version}, but this project needs Node ${supported.join(" or ")}`, fix: "Install the LTS version from https://nodejs.org, or with nvm (reads .nvmrc): nvm install && nvm use" };
}

export function checkEnvFile(cwd: string): CheckResult {
  const name = ".env.local";
  if (existsSync(join(cwd, ".env.local"))) return { name, ok: true, detail: "found" };
  return { name, ok: false, detail: "missing", fix: "Run npm run setup, or copy .env.example to .env.local" };
}

export function checkGeminiKey(settings: Record<string, string | undefined>): CheckResult {
  const name = "Gemini API key";
  if (settings.GEMINI_API_KEY?.trim()) return { name, ok: true, detail: "set (run npm run doctor -- --ai to test it)" };
  return { name, ok: false, detail: "GEMINI_API_KEY is empty", fix: "Create a free key at https://aistudio.google.com/apikey and paste it after GEMINI_API_KEY= in .env.local" };
}

/** Same rule as the app's dataDir(): DATA_DIR resolved against the project folder, default ./data. */
export function resolveDataDir(settings: Record<string, string | undefined>, cwd: string): string {
  return resolve(cwd, settings.DATA_DIR?.trim() || "data");
}

/** Creates the folder when needed, then writes and removes a probe file. */
export function checkDataDir(dir: string): CheckResult {
  const name = "Data folder";
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    const probe = join(dir, `.doctor-${process.pid}`);
    writeFileSync(probe, "ok");
    rmSync(probe);
    return { name, ok: true, detail: `${dir} is writable` };
  } catch (error: unknown) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "error";
    return { name, ok: false, detail: `${dir} is not writable (${code})`, fix: "Point DATA_DIR in .env.local at a folder you can write to" };
  }
}

export function formatResult(result: CheckResult): string {
  const line = `${result.ok ? "ok  " : "FAIL"}  ${result.name}: ${result.detail}`;
  return result.ok || !result.fix ? line : `${line}\n      → ${result.fix}`;
}
