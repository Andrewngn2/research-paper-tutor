/**
 * The built-in database (src/lib/embedded-db.ts): files that survive a restart, one owner at a time, and migrations
 * applied on open. Uses real PGlite folders in a temporary directory.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createDb } from "../src/lib/db.ts";
import { deleteEmbeddedDatabase, EmbeddedDatabaseBusyError, lazyEmbeddedDriver, lockHolder, openEmbeddedDatabase } from "../src/lib/embedded-db.ts";
import { LOCAL_USER_ID } from "./test-db.mts";

function dataFolder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "embedded-db-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a new folder is migrated once and keeps its rows after a restart", async (t) => {
  const env = { DATA_DIR: dataFolder(t) };
  const first = await openEmbeddedDatabase({ env });
  assert.ok(first.applied.includes("0001_baseline.sql"));
  const created = await createDb(first.driver).rpc("get_or_create_paper", { p_arxiv_id: "2999.00001" });
  assert.equal(created.error, null);
  await first.close();

  const second = await openEmbeddedDatabase({ env });
  try {
    assert.deepEqual(second.applied, []);
    const db = createDb(second.driver);
    const again = await db.rpc("get_or_create_paper", { p_arxiv_id: "2999.00001" });
    assert.equal(again.data, created.data);
    const users = await db.rows("select id from public.app_users");
    assert.deepEqual(users.data, [{ id: LOCAL_USER_ID }]);
    const zone = await db.rows("select current_setting('TimeZone') as zone");
    assert.deepEqual(zone.data, [{ zone: "UTC" }]);
  } finally {
    await second.close();
  }
});

test("a second opener is refused while the first is open, and the lock goes away on close", async (t) => {
  const env = { DATA_DIR: dataFolder(t) };
  const lock = join(env.DATA_DIR, "db.lock");
  const open = await openEmbeddedDatabase({ env });
  assert.equal(readFileSync(lock, "utf8").trim(), String(process.pid));
  await assert.rejects(openEmbeddedDatabase({ env }), EmbeddedDatabaseBusyError);
  await assert.rejects(deleteEmbeddedDatabase(env), EmbeddedDatabaseBusyError);
  assert.ok(existsSync(lock), "a refused opener leaves the owner's lock alone");
  await open.close();
  assert.equal(existsSync(lock), false);
  await deleteEmbeddedDatabase(env);
  assert.equal(existsSync(join(env.DATA_DIR, "db")), false);
});

test("a lock left by a crash or from before a reboot does not count", (t) => {
  const lock = join(dataFolder(t), "db.lock");
  assert.equal(lockHolder(lock), null);
  writeFileSync(lock, "2147483646\n");
  assert.equal(lockHolder(lock), null, "no such process");
  writeFileSync(lock, "not a pid");
  assert.equal(lockHolder(lock), null);
  writeFileSync(lock, `${process.pid}\n`);
  assert.equal(lockHolder(lock), process.pid);
  utimesSync(lock, new Date(0), new Date(0));
  assert.equal(lockHolder(lock), null, "written before this computer started");
});

test("the lazy driver opens once for concurrent queries and retries after a failed open", async (t) => {
  const env = { DATA_DIR: dataFolder(t) };
  const migrationsDir = join(env.DATA_DIR, "migrations");
  const { driver, close } = lazyEmbeddedDriver({ env, migrationsDir });
  const db = createDb(driver);
  assert.equal(existsSync(join(env.DATA_DIR, "db")), false, "nothing is created before the first query");
  const failed = await db.rows("select 1 as one");
  assert.ok(failed.error, "the migrations folder is missing");

  mkdirSync(migrationsDir);
  writeFileSync(join(migrationsDir, "0001_t.sql"), "create table public.t (n int); insert into public.t values (1);");
  const answers = await Promise.all([1, 2, 3].map(() => db.rows("select n from public.t")));
  for (const answer of answers) assert.deepEqual(answer.data, [{ n: 1 }]);
  await close();
});

test("an aborted request does not start its query", async (t) => {
  const env = { DATA_DIR: dataFolder(t) };
  const open = await openEmbeddedDatabase({ env });
  try {
    const result = await createDb(open.driver).rows("select 1 as one", [], { signal: AbortSignal.abort() });
    assert.equal(result.data, null);
    assert.ok(result.error);
  } finally {
    await open.close();
  }
});
