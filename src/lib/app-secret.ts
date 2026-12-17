import "server-only";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./file-store";

/**
 * The install's signing secret (T0137), for server-signed tokens such as generation recovery. `APP_SECRET` when it is
 * set (32+ characters); otherwise a random key created once in `<DATA_DIR>/app-secret` (readable by the owner only),
 * so a clone needs no configuration and the key survives restarts. It replaces the Supabase secret key the hosted app
 * borrowed for this.
 */
export function getAppSecret(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const configured = env["APP_SECRET"];
  if (configured) {
    if (configured.length < 32) throw new Error("APP_SECRET must be at least 32 characters.");
    return configured;
  }
  const dir = dataDir(env);
  const file = join(dir, "app-secret");
  try {
    const stored = readFileSync(file, "utf8").trim();
    if (stored.length >= 32) return stored;
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") throw error;
  }
  mkdirSync(dir, { recursive: true });
  const secret = randomBytes(32).toString("hex");
  try {
    // "wx": if another request created it first, keep theirs.
    writeFileSync(file, `${secret}\n`, { flag: "wx", mode: 0o600 });
    return secret;
  } catch (error) {
    if ((error as { code?: unknown }).code !== "EEXIST") throw error;
    return readFileSync(file, "utf8").trim();
  }
}
