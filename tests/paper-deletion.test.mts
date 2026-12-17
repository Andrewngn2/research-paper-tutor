/** T0079 (ported to PostgreSQL and local files in T0137): deleting a saved paper, its PDF and its attempts. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createFileStore, type FileStore } from "../src/lib/file-store.ts";
import { deleteOwnedPaper, originalPdfKey, originalPdfPath } from "../src/lib/paper-deletion.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import { LOCAL_USER_ID, select, seedUser, seedWorkspace, testDb, withFailures } from "./test-db.mts";

const ownerId = LOCAL_USER_ID;
const paperId = "a".repeat(64);
const pdf = new TextEncoder().encode("%PDF-1.7");

async function scenario(t: TestContext, options: { pdfSaved?: boolean } = {}) {
  const database = await testDb();
  const root = mkdtempSync(join(tmpdir(), "t0079-"));
  t.after(async () => { await database.close(); rmSync(root, { recursive: true, force: true }); });
  const files = createFileStore(root);
  await seedWorkspace(database.pg, { id: paperId });
  await database.pg.query(
    `insert into public.question_attempts (owner_user_id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade)
     values ($1, $2, 'paper.pdf', 's1', 'Intro', 1, 'What is the main claim of the paper?', 'An answer.', '{}'::jsonb)`, [ownerId, paperId]);
  if (options.pdfSaved !== false) await files.put(originalPdfKey(ownerId, paperId), pdf);
  return { ...database, files };
}

const counts = async (pg: Parameters<typeof select>[0]) => (await select<{ papers: number; attempts: number }>(pg,
  "select (select count(*)::int from public.paper_workspaces) as papers, (select count(*)::int from public.question_attempts) as attempts"))[0];

test("the stored PDF is scoped to the owner and paper", () => {
  assert.equal(originalPdfPath(ownerId, paperId), `${ownerId}/${paperId}/original.pdf`);
  assert.equal(originalPdfKey(ownerId, paperId), `paper-originals/${ownerId}/${paperId}/original.pdf`);
});

test("deletes the stored PDF, the paper's attempts and the workspace row", async (t) => {
  const s = await scenario(t);
  await deleteOwnedPaper(s.db, s.files, ownerId, paperId);
  assert.equal(await s.files.exists(originalPdfKey(ownerId, paperId)), false);
  assert.deepEqual(await counts(s.pg), { papers: 0, attempts: 0 });
});

test("works when no PDF was ever saved", async (t) => {
  const s = await scenario(t, { pdfSaved: false });
  await deleteOwnedPaper(s.db, s.files, ownerId, paperId);
  assert.deepEqual(await counts(s.pg), { papers: 0, attempts: 0 });
});

test("another user's paper, or a paper that does not exist, is not found and nothing is deleted", async (t) => {
  const s = await scenario(t);
  const other = await seedUser(s.pg, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  const notFound = (error: unknown) => error instanceof WorkspaceError && error.status === 404 && error.code === "PAPER_NOT_FOUND";
  await assert.rejects(deleteOwnedPaper(s.db, s.files, other, paperId), notFound);
  await assert.rejects(deleteOwnedPaper(s.db, s.files, ownerId, "b".repeat(64)), notFound);
  await assert.rejects(deleteOwnedPaper(s.db, s.files, ownerId, "../other-user"), notFound);
  assert.equal(await s.files.exists(originalPdfKey(ownerId, paperId)), true);
  assert.deepEqual(await counts(s.pg), { papers: 1, attempts: 1 });
});

test("a file failure keeps the paper and its attempts, and reports a retryable error", async (t) => {
  const s = await scenario(t);
  const broken: FileStore = { ...s.files, remove: async () => { throw new Error("disk unavailable"); } };
  await assert.rejects(deleteOwnedPaper(s.db, broken, ownerId, paperId), (error: unknown) =>
    error instanceof WorkspaceError && error.status === 503 && error.code === "PAPER_PDF_DELETE_FAILED");
  assert.deepEqual(await counts(s.pg), { papers: 1, attempts: 1 });
});

test("a failed attempt deletion keeps the workspace row so the deletion can be retried", async (t) => {
  const s = await scenario(t);
  await assert.rejects(deleteOwnedPaper(withFailures(s.db, (text) => text.includes("delete from public.question_attempts")), s.files, ownerId, paperId));
  assert.deepEqual(await counts(s.pg), { papers: 1, attempts: 1 });
});

test("a failed workspace deletion is not reported as success", async (t) => {
  const s = await scenario(t);
  await assert.rejects(deleteOwnedPaper(withFailures(s.db, (text) => text.includes("delete from public.paper_workspaces")), s.files, ownerId, paperId));
  assert.equal((await counts(s.pg)).papers, 1);
});
