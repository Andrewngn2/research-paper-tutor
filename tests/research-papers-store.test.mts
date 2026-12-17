/** T0042 (ported to PostgreSQL in T0138): shared paper identity and each account's private library, on real tables. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Db, DbResult } from "../src/lib/db.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import {
  LIBRARY_PAGE_SIZE, MAX_SCOPE_VERSIONS, PaperVersionInputSchema, addLibraryItem, authorizePaperScope,
  decodeLibraryCursor, encodeLibraryCursor, filterAuthorizedVersions, hasLibraryItem, listLibrary, paperVersionSummaryFromRow,
  requirePaperScope, upsertPaper, upsertPaperVersion,
} from "../src/lib/research/papers-store.ts";
import { addToLibrary, seedIndexedPaper, seedPaperVersion, seedSourceFile, seedUser, seedWorkspace, select, spyDb, testDb } from "./test-db.mts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const versionA = "22222222-2222-4222-8222-222222222222";
const versionB = "33333333-3333-4333-8333-333333333333";
const indexA = "44444444-4444-4444-8444-444444444444";

/** A fresh database with accounts A and B. */
async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const s = await testDb();
  t.after(s.close);
  await seedUser(s.pg, userA);
  await seedUser(s.pg, userB);
  return s;
}

/** A database stand-in whose `rpc()` answers `respond`; anything else fails the test (for shapes SQL cannot produce). */
function rpcOnlyDb(respond: (fn: string, args: Readonly<Record<string, unknown>>) => DbResult<unknown>): Db {
  const refuse = () => { throw new Error("unexpected query"); };
  const db: Db = { rows: refuse, execute: refuse, rpc: async (fn, args = {}) => respond(fn, args), transaction: (work) => work(db) };
  return db;
}

async function rejectsWith(promise: Promise<unknown>, code: string, status: number) {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkspaceError && error.code === code && error.status === status);
}

const validInput = {
  arxivId: "2401.12345", version: 2, title: "  A Paper  ", authors: ["A. Author", "B. Author"], abstract: "We study things.",
  licenseUrl: "http://creativecommons.org/licenses/by/4.0/", submittedAt: "2024-01-22T18:00:00Z", metadata: { primaryCategory: "cs.LG" },
};

type VersionRow = Parameters<typeof paperVersionSummaryFromRow>[1];
const versionColumns = (overrides: Partial<VersionRow> = {}): VersionRow => ({
  arxiv_id: "2401.12345", version: 2, title: "A Paper", status: "pending", has_pdf: false, active_index_version_id: null, ...overrides,
});

test("paper version input: valid metadata is trimmed and defaulted", () => {
  const parsed = PaperVersionInputSchema.parse({ arxivId: "hep-th/9901001", version: 1, title: " T ", authors: [], abstract: "" });
  assert.deepEqual(parsed, {
    arxivId: "hep-th/9901001", version: 1, title: "T", authors: [], abstract: "", categories: [], licenseUrl: null, submittedAt: null, metadata: {},
  });
});

test("paper version input: identifiers, URLs, sizes and unknown keys are rejected", () => {
  const invalid: Record<string, unknown>[] = [
    { arxivId: "2401.12345v2" }, { arxivId: "arXiv:2401.12345" }, { version: 0 }, { version: 1.5 }, { title: "   " },
    { licenseUrl: "javascript:alert(1)" }, { submittedAt: "yesterday" }, { authors: [""] },
    { categories: Array.from({ length: 101 }, () => "cs.LG") }, { metadata: { blob: "x".repeat(1_000_001) } }, { extra: true },
  ];
  for (const change of invalid) {
    assert.equal(PaperVersionInputSchema.safeParse({ ...validInput, ...change }).success, false, JSON.stringify(change).slice(0, 80));
  }
});

test("upsertPaperVersion rejects invalid metadata before any database request", async (t) => {
  const s = await setup(t);
  const spy = spyDb(s.db);
  await rejectsWith(upsertPaperVersion(spy.db, { ...validInput, arxivId: "not an id" }), "INVALID_PAPER_VERSION", 400);
  assert.equal(spy.calls.length, 0);
});

test("upsertPaperVersion stores the paper and version once and maps the row to the contract summary", async (t) => {
  const s = await setup(t);
  const first = await upsertPaperVersion(s.db, validInput);
  assert.equal(first.created, true);
  assert.deepEqual(first.summary, { id: first.summary.id, arxivId: "2401.12345", version: 2, title: "A Paper", status: "pending", readable: false, askable: false });
  const [paper] = await select(s.pg, "select id, arxiv_id from public.papers");
  assert.deepEqual(paper, { id: first.paperId, arxiv_id: "2401.12345" });
  const [row] = await select(s.pg, "select title, authors, abstract, categories, license_url, submitted_at, metadata from public.paper_versions where id = $1", [first.summary.id]);
  assert.deepEqual(row, {
    title: "A Paper", authors: ["A. Author", "B. Author"], abstract: "We study things.", categories: [],
    license_url: "http://creativecommons.org/licenses/by/4.0/", submitted_at: new Date("2024-01-22T18:00:00Z"), metadata: { primaryCategory: "cs.LG" },
  });

  // The first stored copy wins: a later call returns the stored row unchanged.
  const again = await upsertPaperVersion(s.db, { ...validInput, title: "Another title" });
  assert.deepEqual(again, { ...first, created: false });
  assert.equal((await select(s.pg, "select 1 from public.paper_versions")).length, 1);
});

test("upsertPaperVersion fails loudly when the function does not return exactly one row", async () => {
  await assert.rejects(upsertPaperVersion(rpcOnlyDb(() => ({ data: [], error: null })), validInput));
});

test("summary mapping: askable requires a stored PDF and an active index; unknown statuses are rejected", () => {
  const map = (overrides: Partial<VersionRow>) => paperVersionSummaryFromRow(versionA, versionColumns(overrides));
  assert.deepEqual([map({}).readable, map({}).askable], [false, false]);
  assert.deepEqual([map({ has_pdf: true }).readable, map({ has_pdf: true }).askable], [true, false]);
  assert.deepEqual([map({ has_pdf: true, active_index_version_id: indexA }).readable, map({ has_pdf: true, active_index_version_id: indexA }).askable], [true, true]);
  // An index without a stored PDF is inconsistent; it degrades to not askable instead of breaking the library.
  assert.equal(map({ has_pdf: false, active_index_version_id: indexA }).askable, false);
  assert.throws(() => map({ status: "building" }));
  assert.throws(() => map({ title: "" }));
});

test("upsertPaper validates the arXiv ID and returns the paper UUID", async (t) => {
  const s = await setup(t);
  const spy = spyDb(s.db);
  const paperId = await upsertPaper(spy.db, "2401.12345");
  assert.equal(await upsertPaper(spy.db, "2401.12345"), paperId, "the shared row is created once");
  assert.deepEqual(await select(s.pg, "select id, arxiv_id from public.papers"), [{ id: paperId, arxiv_id: "2401.12345" }]);
  await rejectsWith(upsertPaper(spy.db, "2401.12345v1"), "INVALID_ARXIV_ID", 400);
  assert.equal(spy.calls.length, 2, "an invalid ID makes no request");
});

test("addLibraryItem returns the added item and treats a missing version as not found", async (t) => {
  const s = await setup(t);
  const version = await seedPaperVersion(s.db, "2401.12345", 2);
  const added = await addLibraryItem(s.db, userA, version);
  assert.equal(added.paperVersionId, version);
  assert.equal(added.created, true);
  assert.match(added.addedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(await addLibraryItem(s.db, userA, version), { ...added, created: false }, "adding it again is not an error");
  assert.equal(await hasLibraryItem(s.db, userA, version), true);
  assert.equal(await hasLibraryItem(s.db, userB, version), false);

  const spy = spyDb(s.db);
  await rejectsWith(addLibraryItem(spy.db, userA, versionB), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(addLibraryItem(spy.db, userA, "not-a-uuid"), "PAPER_VERSION_NOT_FOUND", 404);
  assert.equal(spy.calls.length, 1, "a malformed ID makes no request");
  assert.equal((await select(s.pg, "select 1 from public.library_items")).length, 1);
});

test("library cursors keep the database timestamp verbatim, including microseconds", () => {
  const addedAt = "2026-11-17T12:00:00.123456+00:00";
  const cursor = encodeLibraryCursor({ addedAt, paper: { id: versionA } });
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeLibraryCursor(cursor), { addedAt, paperVersionId: versionA });
  for (const bad of ["", "not base64!", Buffer.from("[1,2]").toString("base64url"), Buffer.from(JSON.stringify(["yesterday", versionA])).toString("base64url"), "a".repeat(201)]) {
    assert.throws(() => decodeLibraryCursor(bad), (error: unknown) => error instanceof WorkspaceError && error.code === "INVALID_CURSOR");
  }
});

test("listLibrary returns a page of entries and a cursor from the last item when more rows exist", async (t) => {
  const s = await setup(t);
  const workspaceId = "a".repeat(64);
  await seedWorkspace(s.pg, { userId: userA, id: workspaceId });
  const ids: string[] = [];
  for (let i = 0; i <= LIBRARY_PAGE_SIZE; i++) {
    const id = await seedPaperVersion(s.db, "2401.12345", i + 1, "A Paper");
    await addToLibrary(s.db, userA, id);
    // Newest first: version 1 was added last, and every timestamp has microseconds.
    await s.pg.query("update public.library_items set added_at = $2 where paper_version_id = $1", [id, `2026-11-17T12:00:${String(59 - i).padStart(2, "0")}.000001+00:00`]);
    ids.push(id);
  }
  await s.pg.query("update public.library_items set workspace_id = $2 where paper_version_id = $1", [ids[0], workspaceId]);
  await seedSourceFile(s.db, ids[0]);
  const other = await seedPaperVersion(s.db, "2401.54321", 1);
  await addToLibrary(s.db, userB, other);

  const first = await listLibrary(s.db, userA, null);
  assert.equal(first.items.length, LIBRARY_PAGE_SIZE);
  assert.deepEqual(first.items[0], {
    paper: { id: ids[0], arxivId: "2401.12345", version: 1, title: "A Paper", status: "pending", readable: true, askable: false },
    addedAt: "2026-11-17T12:00:59.000001+00:00", lastOpenedAt: null, workspaceId,
  });
  assert.deepEqual(first.items.map((item) => item.paper.id), ids.slice(0, LIBRARY_PAGE_SIZE));
  assert.ok(first.nextCursor);
  assert.deepEqual(decodeLibraryCursor(first.nextCursor), { addedAt: first.items[LIBRARY_PAGE_SIZE - 1].addedAt, paperVersionId: ids[LIBRARY_PAGE_SIZE - 1] });

  const second = await listLibrary(s.db, userA, first.nextCursor);
  assert.deepEqual(second.items.map((item) => item.paper.id), [ids[LIBRARY_PAGE_SIZE]]);
  assert.equal(second.nextCursor, null);
  assert.deepEqual((await listLibrary(s.db, userB, null)).items.map((item) => item.paper.id), [other], "each account sees only its own library");
});

test("listLibrary rejects a tampered cursor before any database request", async (t) => {
  const s = await setup(t);
  const spy = spyDb(s.db);
  await rejectsWith(listLibrary(spy.db, userA, "tampered"), "INVALID_CURSOR", 400);
  assert.equal(spy.calls.length, 0);
});

test("filterAuthorizedVersions keeps only requested, returned IDs once each in request order", () => {
  const rows = [
    { paperVersionId: versionB, activeIndexVersionId: null },
    { paperVersionId: versionA, activeIndexVersionId: indexA },
    { paperVersionId: "55555555-5555-4555-8555-555555555555", activeIndexVersionId: null },
  ];
  assert.deepEqual(filterAuthorizedVersions([versionA, versionA, "66666666-6666-4666-8666-666666666666", versionB], rows), [
    { paperVersionId: versionA, activeIndexVersionId: indexA },
    { paperVersionId: versionB, activeIndexVersionId: null },
  ]);
  assert.deepEqual(filterAuthorizedVersions([], rows), []);
});

/** Version A (indexed and askable) in A's library, version B in B's. */
async function libraryDatabase(t: { after: (fn: () => Promise<void>) => void }) {
  const s = await setup(t);
  const indexed = await seedIndexedPaper(s.db, { userId: userA });
  const other = await seedPaperVersion(s.db, "2401.54321", 1);
  await addToLibrary(s.db, userB, other);
  return { ...s, a: indexed.paperVersionId, b: other, index: indexed.indexVersionId };
}

test("authorizePaperScope: another account's version is not authorized", async (t) => {
  const w = await libraryDatabase(t);
  assert.deepEqual(await authorizePaperScope(w.db, userA, [w.a, w.b]), [{ paperVersionId: w.a, activeIndexVersionId: w.index }]);
  assert.deepEqual(await authorizePaperScope(w.db, userB, [w.a]), []);
  assert.deepEqual(await authorizePaperScope(w.db, userB, [w.b]), [{ paperVersionId: w.b, activeIndexVersionId: null }]);
});

test("authorizePaperScope drops a response row that was never requested", async () => {
  const db = rpcOnlyDb(() => ({ data: [
    { paper_version_id: versionA, active_index_version_id: indexA },
    { paper_version_id: versionB, active_index_version_id: null },
  ], error: null }));
  assert.deepEqual(await authorizePaperScope(db, userA, [versionA]), [{ paperVersionId: versionA, activeIndexVersionId: indexA }]);
});

test("authorizePaperScope filters malformed and duplicate IDs and bounds the request", async (t) => {
  const w = await libraryDatabase(t);
  const spy = spyDb(w.db);
  assert.deepEqual(await authorizePaperScope(spy.db, userA, ["not-a-uuid", w.a, w.a]), [{ paperVersionId: w.a, activeIndexVersionId: w.index }]);
  assert.deepEqual(spy.calls[0].params, { p_user_id: userA, p_paper_version_ids: [w.a] });

  assert.deepEqual(await authorizePaperScope(spy.db, userA, []), []);
  assert.deepEqual(await authorizePaperScope(spy.db, userA, ["not-a-uuid"]), []);
  assert.deepEqual(await authorizePaperScope(spy.db, "not-a-uuid", [w.a]), []);
  assert.equal(spy.calls.length, 1);

  const many = Array.from({ length: MAX_SCOPE_VERSIONS + 1 }, (_, i) => `77777777-7777-4777-8777-${String(i).padStart(12, "0")}`);
  await rejectsWith(authorizePaperScope(spy.db, userA, many), "TOO_MANY_PAPERS", 400);
  assert.equal(spy.calls.length, 1);
});

test("requirePaperScope answers 404 unless every requested version is in the caller's library", async (t) => {
  const w = await libraryDatabase(t);
  assert.deepEqual(await requirePaperScope(w.db, userA, [w.a]), [{ paperVersionId: w.a, activeIndexVersionId: w.index }]);
  await rejectsWith(requirePaperScope(w.db, userA, [w.a, w.b]), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(requirePaperScope(w.db, userB, [w.a]), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(requirePaperScope(w.db, userA, [w.a, "not-a-uuid"]), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(requirePaperScope(w.db, userA, []), "PAPER_VERSION_NOT_FOUND", 404);
});
