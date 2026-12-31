/**
 * T0136: the plain-PostgreSQL migration runner's pure parts (src/lib/migrations.ts) and the shipped baseline.
 * Offline: no database.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checksum,
  describeDatabaseUrl,
  planMigrations,
  readMigrationFiles,
  resolveDatabaseUrl,
  type MigrationFile,
} from "../src/lib/migrations.ts";

function withDir(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "t0136-"));
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const file = (name: string, sql = `-- ${name}`): MigrationFile => ({ name, sql, checksum: checksum(sql) });

test("migration files are read in number order with their checksums, ignoring other files", () => {
  withDir({ "0002_more.sql": "select 2;", "0001_baseline.sql": "select 1;", "README.md": "notes" }, (dir) => {
    const files = readMigrationFiles(dir);
    assert.deepEqual(files.map((f) => f.name), ["0001_baseline.sql", "0002_more.sql"]);
    assert.equal(files[0].checksum, checksum("select 1;"));
  });
});

test("a badly named or duplicate-numbered migration is refused", () => {
  withDir({ "baseline.sql": "" }, (dir) => assert.throws(() => readMigrationFiles(dir), /not named like 0001_description\.sql/));
  withDir({ "0001_a.sql": "", "0001_b.sql": "" }, (dir) => assert.throws(() => readMigrationFiles(dir), /share the number 0001/));
});

test("a fresh database gets every migration; an up-to-date one gets none", () => {
  const files = [file("0001_baseline.sql"), file("0002_more.sql")];
  assert.deepEqual(planMigrations(files, []).pending.map((f) => f.name), ["0001_baseline.sql", "0002_more.sql"]);
  const done = planMigrations(files, files.map(({ name, checksum: sum }) => ({ name, checksum: sum })));
  assert.deepEqual(done, { applied: ["0001_baseline.sql", "0002_more.sql"], pending: [], problems: [] });
});

test("only the new migration is pending after an earlier one ran", () => {
  const files = [file("0001_baseline.sql"), file("0002_more.sql")];
  const plan = planMigrations(files, [{ name: "0001_baseline.sql", checksum: files[0].checksum }]);
  assert.deepEqual(plan.pending.map((f) => f.name), ["0002_more.sql"]);
  assert.deepEqual(plan.problems, []);
});

test("an edited, missing or skipped migration is a problem", () => {
  const files = [file("0001_baseline.sql"), file("0002_more.sql"), file("0003_last.sql")];
  const edited = planMigrations(files, [{ name: "0001_baseline.sql", checksum: "old" }]);
  assert.match(edited.problems.join(), /0001_baseline\.sql changed after it was applied/);

  const missing = planMigrations(files, [{ name: "0000_gone.sql", checksum: "x" }]);
  assert.match(missing.problems.join(), /0000_gone\.sql was applied but its file is missing/);

  const skipped = planMigrations(files, [
    { name: "0001_baseline.sql", checksum: files[0].checksum },
    { name: "0003_last.sql", checksum: files[2].checksum },
  ]);
  assert.match(skipped.problems.join(), /0002_more\.sql is older than the applied 0003_last\.sql but never ran/);
});

test("DATABASE_URL comes from the environment first, then .env.local, else nothing", () => {
  withDir({ ".env.local": "GEMINI_API_KEY=x\nDATABASE_URL=postgres://a:b@127.0.0.1:1/fromfile\n" }, (dir) => {
    assert.equal(resolveDatabaseUrl({ DATABASE_URL: "postgres://env" }, dir), "postgres://env");
    assert.equal(resolveDatabaseUrl({}, dir), "postgres://a:b@127.0.0.1:1/fromfile");
  });
  withDir({ ".env.local": "DATABASE_URL=\n" }, (dir) => assert.equal(resolveDatabaseUrl({}, dir), undefined));
  withDir({}, (dir) => assert.equal(resolveDatabaseUrl({}, dir), undefined));
});

test("database descriptions never include the password", () => {
  assert.equal(describeDatabaseUrl("postgres://hugrpt:secret@127.0.0.1:54329/hugrpt"), "127.0.0.1:54329/hugrpt");
  assert.equal(describeDatabaseUrl("postgres://u:p@db.example/app"), "db.example:5432/app");
  assert.doesNotMatch(describeDatabaseUrl("not a url :secret@"), /secret/);
});

test("the shipped baseline is plain PostgreSQL: no Supabase roles, auth, storage or pg_cron, and one local user", () => {
  const files = readMigrationFiles(fileURLToPath(new URL("../db/migrations/", import.meta.url)));
  assert.equal(files[0].name, "0001_baseline.sql");
  const sql = readFileSync(new URL("../db/migrations/0001_baseline.sql", import.meta.url), "utf8");
  // Comments and quoted text (table comments) may name the old pieces; statements may not.
  const code = sql.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  const absent: [RegExp, string][] = [
    [/\b(anon|authenticated|service_role)\b/, "Supabase roles"],
    [/\bauth\.(users|uid)\b/, "Supabase Auth"],
    [/\bstorage\.(buckets|objects)\b/, "Supabase Storage"],
    [/\bcron\.schedule\b|pg_cron/, "pg_cron"],
    [/row level security|create policy/i, "row level security"],
  ];
  for (const [pattern, label] of absent) assert.equal(pattern.test(code), false, `no ${label}`);
  assert.equal(/create extension if not exists vector with schema extensions;/.test(code), true, "pgvector");
  assert.equal(sql.includes("insert into public.app_users (id) values ('00000000-0000-4000-8000-000000000001');"), true, "the local user");
  assert.equal((code.match(/references public\.app_users\(id\)/g) ?? []).length, 7, "every former auth.users key");
});
