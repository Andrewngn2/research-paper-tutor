/**
 * Real PostgreSQL for tests (T0137): PGlite (PostgreSQL compiled to WebAssembly, in-process) with pgvector and the
 * app's own `db/migrations/`, behind the same {@link Db} interface the app uses. No server, no network.
 *
 * The schema is migrated once per test process; {@link testDb} hands each test a clone of it, so tests never see each
 * other's rows. Not a test file (the runner loads tests/*.test.mts).
 */
import { after } from "node:test";
import { PGlite, type PGliteInterface, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { readMigrationFiles } from "../scripts/lib/migrations.mts";
import { createDb, type Db, type DbDriver } from "../src/lib/db.ts";

/** The user the baseline seeds; every local-install request acts as this account. */
export const LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001";

let template: Promise<PGliteInterface> | undefined;

// The open template would keep the test process alive; close it once the file's tests finish.
after(async () => {
  if (template) await (await template).close();
});

async function migratedTemplate(): Promise<PGliteInterface> {
  const pg = await PGlite.create({ extensions: { vector } });
  for (const file of readMigrationFiles(new URL("../db/migrations/", import.meta.url).pathname)) await pg.exec(file.sql);
  return pg;
}

type Queryable = Pick<PGliteInterface, "query" | "exec"> | Transaction;

function driver(pg: Queryable, depth: number, transact: (work: (tx: Transaction) => Promise<unknown>) => Promise<unknown>): DbDriver {
  return {
    async query(text, params) {
      const result = await pg.query<Record<string, unknown>>(text, [...params]);
      return { rows: result.rows, count: result.affectedRows ?? result.rows.length };
    },
    async transaction(work) {
      if (depth === 0) {
        return (await transact((tx) => work(driver(tx, 1, transact)))) as Awaited<ReturnType<typeof work>>;
      }
      // Nested: a savepoint, like postgres.js inside a transaction.
      const name = `sp_${depth}`;
      await pg.exec(`savepoint ${name}`);
      try {
        const value = await work(driver(pg, depth + 1, transact));
        await pg.exec(`release savepoint ${name}`);
        return value;
      } catch (error) {
        await pg.exec(`rollback to savepoint ${name}`);
        throw error;
      }
    },
  };
}

export type TestDb = { db: Db; pg: PGliteInterface; close: () => Promise<void> };

/** A fresh, migrated database for one test. Call `close()` when done (or use `t.after`). */
export async function testDb(): Promise<TestDb> {
  template ??= migratedTemplate();
  const pg = await (await template).clone();
  const db = createDb(driver(pg, 0, (work) => pg.transaction(work)));
  return { db, pg, close: () => pg.close() };
}

/** Rows of `text` as plain objects, for assertions. */
export async function select<T = Record<string, unknown>>(pg: PGliteInterface, text: string, params: unknown[] = []): Promise<T[]> {
  return (await pg.query<T>(text, params)).rows;
}

/** Another account, for "someone else's row" tests. */
export async function seedUser(pg: PGliteInterface, id: string): Promise<string> {
  await pg.query("insert into public.app_users (id) values ($1) on conflict do nothing", [id]);
  return id;
}

export type SeedWorkspace = {
  userId?: string;
  id: string;
  sections?: unknown[];
  progress?: unknown;
  paperMetadata?: unknown;
  filename?: string;
  text?: string;
};

/** A saved paper workspace (the learning side's paper), with sensible defaults for the required columns. */
export async function seedWorkspace(pg: PGliteInterface, workspace: SeedWorkspace): Promise<void> {
  await pg.query(
    `insert into public.paper_workspaces (user_id, id, filename, extracted_text, sections, parser_version, progress, paper_metadata)
     values ($1, $2, $3, $4, $5::jsonb, 'test-parser', coalesce($6::jsonb, '{"sectionId":null,"pdfPage":1,"sections":{}}'::jsonb), $7::jsonb)`,
    [
      workspace.userId ?? LOCAL_USER_ID, workspace.id, workspace.filename ?? "paper.pdf", workspace.text ?? "Paper text.",
      JSON.stringify(workspace.sections ?? [{ id: "s1", title: "Intro", order: 1, content: "a" }]),
      workspace.progress === undefined ? null : JSON.stringify(workspace.progress),
      workspace.paperMetadata === undefined || workspace.paperMetadata === null ? null : JSON.stringify(workspace.paperMetadata),
    ],
  );
}

/** An arXiv paper version through the schema's own functions; returns its id. */
export async function seedPaperVersion(db: Db, arxivId: string, version = 1, title = "A paper"): Promise<string> {
  const paper = await db.rpc("get_or_create_paper", { p_arxiv_id: arxivId });
  if (paper.error) throw new Error(paper.error.message);
  const created = await db.rpc("get_or_create_paper_version", {
    p_arxiv_id: arxivId, p_version: version, p_title: title, p_authors: [], p_abstract: "", p_categories: [],
    p_license_url: null, p_submitted_at: null, p_metadata: {},
  });
  if (created.error) throw new Error(created.error.message);
  const row = Array.isArray(created.data) ? created.data[0] : created.data;
  return (row as { id: string }).id;
}

export async function addToLibrary(db: Db, userId: string, paperVersionId: string): Promise<void> {
  const added = await db.rpc("add_library_item", { p_user_id: userId, p_paper_version_id: paperVersionId });
  if (added.error) throw new Error(added.error.message);
}

/** A {@link Db} whose statements matching `fails` answer a database error instead of running, for failure-path tests. */
export function withFailures(db: Db, fails: (text: string) => boolean): Db {
  const error = { code: "08006", message: "database unavailable", details: null, hint: null };
  return {
    rows: async (text, params, options) => (fails(text) ? { data: null, error } : db.rows(text, params, options)),
    execute: async (text, params, options) => (fails(text) ? { data: null, error } : db.execute(text, params, options)),
    rpc: async (fn, args, options) => (fails(fn) ? { data: null, error } : db.rpc(fn, args, options)),
    transaction: (work) => db.transaction((tx) => work(withFailures(tx, fails))),
  };
}
