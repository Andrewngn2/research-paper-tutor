/**
 * Real PostgreSQL for tests (T0137): PGlite (PostgreSQL compiled to WebAssembly, in-process) with pgvector and the
 * app's own `db/migrations/`, behind the same {@link Db} interface the app uses. No server, no network.
 *
 * The schema is migrated once per test process; {@link testDb} hands each test a clone of it, so tests never see each
 * other's rows. Not a test file (the runner loads tests/*.test.mts).
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { PGlite, type PGliteInterface, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { bagOfWordsVector } from "../scripts/eval/lib/embedders.ts";
import { readMigrationFiles } from "../scripts/lib/migrations.mts";
import { createDb, type Db, type DbDriver, type DbError, type DbParam } from "../src/lib/db.ts";
import { storeDocumentBuild } from "../src/lib/document/build-store.ts";
import { createFileStore, type FileStore } from "../src/lib/file-store.ts";
import { sha256Hex, sourceFileKey, sourceStoragePath, type SourceKind } from "../src/lib/ingestion/sources.ts";
import { CanonicalDocumentSchema, type CanonicalDocument } from "../src/lib/research/contracts.ts";
import { chunkDocument, type ChunkSet } from "../src/lib/retrieval/chunker.ts";
import { storeChunkSet } from "../src/lib/retrieval/chunk-store.ts";
import { documentEmbeddingText } from "../src/lib/retrieval/embeddings.ts";
import { ensureIndexVersion, listMissingEmbeddings, publishIndexVersion, storeEmbeddings, validateIndexVersion } from "../src/lib/retrieval/index-store.ts";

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

// ---------------------------------------------------------------------------------------------------------------
// Research helpers (T0138)
// ---------------------------------------------------------------------------------------------------------------

/** One call a {@link spyDb} saw: the SQL text (or function name) and its parameters (or named arguments). */
export type DbCall =
  | { kind: "rows" | "execute"; target: string; params: readonly DbParam[] }
  | { kind: "rpc"; target: string; params: Readonly<Record<string, unknown>> };
/** Answers a call with an error instead of running it, or null to run it. */
export type DbFault = (call: DbCall) => DbError | null;

export const dbError = (code: string, message = "Test fault."): DbError => ({ code, message, details: null, hint: null });

/** `db` recording every call (also inside transactions); `fail` can answer chosen calls with an error. */
export function spyDb(db: Db, fail: DbFault = () => null): { db: Db; calls: DbCall[] } {
  const calls: DbCall[] = [];
  const wrap = (inner: Db): Db => ({
    async rows(text, params = [], options) {
      const call: DbCall = { kind: "rows", target: text, params };
      calls.push(call);
      const error = fail(call);
      return error ? { data: null, error } : inner.rows(text, params, options);
    },
    async execute(text, params = [], options) {
      const call: DbCall = { kind: "execute", target: text, params };
      calls.push(call);
      const error = fail(call);
      return error ? { data: null, error } : inner.execute(text, params, options);
    },
    async rpc(fn, args = {}, options) {
      const call: DbCall = { kind: "rpc", target: fn, params: args };
      calls.push(call);
      const error = fail(call);
      return error ? { data: null, error } : inner.rpc(fn, args, options);
    },
    transaction: (work) => inner.transaction((tx) => work(wrap(tx))),
  });
  return { db: wrap(db), calls };
}

/** A fresh file store in a temporary folder, removed when the test ends. */
export async function testFileStore(t: { after: (fn: () => Promise<void>) => void }): Promise<{ files: FileStore; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "research-files-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { files: createFileStore(root), root };
}

export type SeededSource = { id: string; sha256: string; byteSize: number; storagePath: string };

/** A version's `source_files` row for `bytes` (a PDF unless `kind` says otherwise) and, with `files`, its stored object. */
export async function seedSourceFile(
  db: Db, paperVersionId: string, options: { kind?: SourceKind; bytes?: Uint8Array; sha256?: string; files?: FileStore } = {},
): Promise<SeededSource> {
  const kind = options.kind ?? "pdf";
  const bytes = options.bytes ?? new TextEncoder().encode(`%PDF-1.7\n% test source for ${paperVersionId}\n%%EOF\n`);
  const sha256 = options.sha256 ?? sha256Hex(bytes);
  const storagePath = sourceStoragePath(sha256, kind);
  const inserted = await db.rows(
    `insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [paperVersionId, kind, sha256, bytes.byteLength, storagePath, `https://export.arxiv.org/${kind}/test`],
  );
  if (inserted.error) throw new Error(inserted.error.message);
  if (options.files) await options.files.put(sourceFileKey(storagePath), bytes, { overwrite: true });
  return { id: (inserted.data[0] as { id: string }).id, sha256, byteSize: bytes.byteLength, storagePath };
}

const FIXTURES = new URL("../fixtures/research/contracts/", import.meta.url);
/** The contracts fixture build (2 pages, 16 elements) that {@link seedIndexedPaper} stores. */
export const FIXTURE_DOCUMENT: CanonicalDocument = CanonicalDocumentSchema.parse(
  JSON.parse(await readFile(new URL("canonical-document.valid.synthetic-filter.json", FIXTURES), "utf8")),
);

export type IndexedPaper = {
  paperVersionId: string; pdfSourceId: string; buildId: string; chunkSetId: string; indexVersionId: string; chunkSet: ChunkSet;
};

/**
 * A searchable paper through the shipped stores, as ingestion leaves it: the fixture build (with the fixture's arXiv
 * ID, title, authors and CC BY license unless overridden), its `chunk-v1` set, embeddings from `embed` (default: a
 * hashed bag of words over the embedding text, so dense search follows word overlap), and a published index version.
 * With `userId`, the version is also added to that account's library.
 */
export async function seedIndexedPaper(
  db: Db,
  options: { arxivId?: string; version?: number; userId?: string; embed?: (text: string) => number[]; document?: CanonicalDocument } = {},
): Promise<IndexedPaper> {
  const document = options.document ?? FIXTURE_DOCUMENT;
  const created = await db.rpc("get_or_create_paper_version", {
    p_arxiv_id: options.arxivId ?? document.metadata.arxivId, p_version: options.version ?? document.metadata.version,
    p_title: document.metadata.title, p_authors: document.metadata.authors, p_abstract: "", p_categories: [],
    p_license_url: document.metadata.licenseUrl ?? null, p_submitted_at: null, p_metadata: {},
  });
  if (created.error) throw new Error(created.error.message);
  const paperVersionId = (created.data as Array<{ id: string }>)[0].id;
  const source = await seedSourceFile(db, paperVersionId, { sha256: document.build.pdfSha256 });
  const build = await storeDocumentBuild(db, {
    paperVersionId, pdfSourceId: source.id, builderVersion: document.build.builderVersion, extractorVersion: document.build.extractorVersion,
    quality: document.build.quality, pages: document.pages, elements: document.elements, relations: document.relations,
  });
  const elements = document.elements.map((element) => ({ id: element.id, ordinal: element.ordinal, kind: element.kind, sectionPath: element.sectionPath, text: element.text }));
  const chunkSet = chunkDocument({ title: document.metadata.title, elements });
  const stored = await storeChunkSet(db, build.buildId, chunkSet, elements);
  const index = await ensureIndexVersion(db, stored.chunkSetId);
  const embed = options.embed ?? ((text: string) => bagOfWordsVector(text));
  for (let missing = await listMissingEmbeddings(db, index.indexVersionId, 100); missing.length > 0; missing = await listMissingEmbeddings(db, index.indexVersionId, 100)) {
    await storeEmbeddings(db, index.indexVersionId, missing.map((chunk) => ({
      chunkId: chunk.chunkId, embedding: embed(documentEmbeddingText(document.metadata.title, chunk.contextHeader, chunk.text)),
    })));
  }
  const validation = await validateIndexVersion(db, index.indexVersionId);
  if (validation.status !== "validating") throw new Error(`Index validation: ${validation.status} ${validation.problems.join("; ")}`);
  const published = await publishIndexVersion(db, index.indexVersionId, null);
  if (published.state !== "published") throw new Error(`Publish: ${published.state}`);
  if (options.userId) await addToLibrary(db, options.userId, paperVersionId);
  return { paperVersionId, pdfSourceId: source.id, buildId: build.buildId, chunkSetId: stored.chunkSetId, indexVersionId: index.indexVersionId, chunkSet };
}
