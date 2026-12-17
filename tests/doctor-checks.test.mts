import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, chmodSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  checkDataDir, checkEnvFile, checkGeminiKey, checkNodeVersion, formatResult, readSettings, resolveDataDir,
} from "../scripts/lib/doctor-checks.mts";

function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "hugrpt-doctor-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("Node version must match the engines major", () => {
  assert.equal(checkNodeVersion("v24.21.0", ">=24.0.0 <25.0.0").ok, true);
  const old = checkNodeVersion("v22.3.0", ">=24.0.0 <25.0.0");
  assert.equal(old.ok, false);
  assert.match(old.fix ?? "", /\.nvmrc/);
  assert.equal(checkNodeVersion("v22.3.0", undefined).ok, true);
});

test("settings merge .env.local under the shell environment", (t) => {
  const dir = tempDir(t);
  assert.deepEqual(readSettings({ A: "1" }, dir), { A: "1" });
  writeFileSync(join(dir, ".env.local"), "GEMINI_API_KEY=from-file\nDATA_DIR=custom\n");
  const settings = readSettings({ GEMINI_API_KEY: "from-shell" }, dir);
  assert.equal(settings.GEMINI_API_KEY, "from-shell");
  assert.equal(settings.DATA_DIR, "custom");
  assert.equal(checkEnvFile(dir).ok, true);
});

test(".env.local and the Gemini key are reported with a fix when missing", (t) => {
  const dir = tempDir(t);
  assert.equal(checkEnvFile(dir).ok, false);
  assert.equal(checkGeminiKey({ GEMINI_API_KEY: "  " }).ok, false);
  assert.match(checkGeminiKey({}).fix ?? "", /aistudio\.google\.com/);
  assert.equal(checkGeminiKey({ GEMINI_API_KEY: "k" }).ok, true);
});

test("data folder resolves like the app and is probed without leaving files", (t) => {
  const dir = tempDir(t);
  assert.equal(resolveDataDir({}, dir), join(dir, "data"));
  assert.equal(resolveDataDir({ DATA_DIR: "elsewhere" }, dir), join(dir, "elsewhere"));
  const data = join(dir, "data");
  assert.equal(checkDataDir(data).ok, true);
  assert.equal(existsSync(data), true);
  assert.deepEqual(readdirSync(data), []);
});

test("an unwritable data folder fails with a fix", { skip: process.getuid?.() === 0 ? "root can write anywhere" : false }, (t) => {
  const dir = tempDir(t);
  const locked = join(dir, "locked");
  checkDataDir(locked);
  chmodSync(locked, 0o500);
  const result = checkDataDir(locked);
  assert.equal(result.ok, false);
  assert.match(formatResult(result), /FAIL.*\n.*DATA_DIR/);
});
