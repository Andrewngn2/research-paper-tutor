/**
 * Shared helpers for the T0054 evaluation harness (plan §12.5): repository paths, the gitignored cache directory,
 * a strict command-line parser, hashing and JSON files. No network, no database, no environment secrets.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository root (this file is `scripts/eval/lib/common.ts`). */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/** Every cache and result of the harness lives here; `.gitignore` lists it. */
export const CACHE_DIR = `${REPO_ROOT}.eval-cache/`;
export const BENCHMARK_DIR = `${REPO_ROOT}fixtures/research/benchmark/`;
export const ELEMENT_FIXTURE_DIR = `${REPO_ROOT}fixtures/research/doc-v1-elements/`;

export const sha256Hex = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Writes through a temporary file and a rename, so an interrupted run never leaves half a file. */
export function writeFileAtomic(path: string, contents: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, contents);
  renameSync(temporary, path);
}

export function writeJson(path: string, value: unknown): void {
  writeFileAtomic(path, `${JSON.stringify(value, null, 1)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------

export type OptionSpec = Readonly<Record<string, "flag" | "value">>;
export type ParsedArgs = { positional: string[]; flags: Set<string>; values: Map<string, string> };

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** `--name value` and `--flag` only; an unknown option is an error, so a typo never silently changes a run. */
export function parseArgs(argv: readonly string[], spec: OptionSpec): ParsedArgs {
  const parsed: ParsedArgs = { positional: [], flags: new Set(), values: new Map() };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      parsed.positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const equals = body.indexOf("=");
    const name = equals === -1 ? body : body.slice(0, equals);
    const inline = equals === -1 ? undefined : body.slice(equals + 1);
    const kind = spec[name];
    if (kind === undefined) throw new UsageError(`Unknown option --${name}.`);
    if (kind === "flag") {
      if (inline !== undefined) throw new UsageError(`--${name} takes no value.`);
      parsed.flags.add(name);
      continue;
    }
    const value = inline ?? argv[index + 1];
    if (value === undefined || (inline === undefined && value.startsWith("--"))) throw new UsageError(`--${name} needs a value.`);
    if (inline === undefined) index += 1;
    parsed.values.set(name, value);
  }
  return parsed;
}

export function intOption(args: ParsedArgs, name: string, fallback: number, min = 0): number {
  const raw = args.values.get(name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) < min) throw new UsageError(`--${name} must be an integer ≥ ${min}.`);
  return Number(raw);
}

/** Runs a CLI main, printing usage errors without a stack trace. */
export async function runMain(main: () => Promise<number | void>): Promise<void> {
  try {
    const code = await main();
    if (typeof code === "number") process.exitCode = code;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`error: ${error.message}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
}

export const round = (value: number, digits = 3) => Number(value.toFixed(digits));
