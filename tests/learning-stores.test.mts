/**
 * T0137: the learning-side stores' SQL on real PostgreSQL (PGlite with the app's schema) — saved papers and their
 * library pages, progress saves, original PDFs, folders, content flags, lesson figures, grade challenges and AI usage.
 * Each test gets its own database through setDb().
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setDb } from "../src/lib/db.ts";
import { createFileStore } from "../src/lib/file-store.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import {
  createPaperWorkspace, listPaperWorkspaces, loadOwnedPaper, readOriginalPdf, saveOriginalPdf, saveWorkspaceProgress,
} from "../src/lib/paper-workspaces-store.ts";
import { createFolder, deleteFolder, listFolderLibrary, placePaper, updateFolder } from "../src/lib/paper-folders-store.ts";
import { deleteFlag, listFlags, saveFlag } from "../src/lib/content-flags-store.ts";
import { createLessonFigureStore } from "../src/lib/lesson-figure-store.ts";
import { claimCheckpointChallenge, releaseCheckpointChallenge, type CheckpointChallengeContext } from "../src/lib/grade-challenge-store.ts";
import { readDailyUsage, reserveAiCall } from "../src/lib/ai-usage.ts";
import { LOCAL_USER_ID, select, seedUser, testDb } from "./test-db.mts";

const user = LOCAL_USER_ID;
const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const paperText = "Abstract\nWe study how attention helps translation.\n\n1 Introduction\nTranslation models read a sentence and write another one in a different language.";

async function database(t: TestContext) {
  const handle = await testDb();
  setDb(handle.db);
  t.after(async () => { setDb(null); await handle.close(); });
  return handle;
}

const notFound = (code: string) => (error: unknown) => error instanceof WorkspaceError && error.code === code;

test("a new paper is saved once; a second upload of the same text is a duplicate that keeps progress", async (t) => {
  const { pg } = await database(t);
  const first = await createPaperWorkspace(user, { filename: "paper.pdf", text: paperText });
  assert.equal(first.duplicate, false);
  assert.ok(first.paper.sections.length >= 1);
  assert.equal(first.paper.revision, 0);
  const saved = await saveWorkspaceProgress(user, first.paper.id, { expectedRevision: 0, progress: { ...first.paper.progress, pdfPage: 3 } });
  assert.equal(saved.revision, 1);

  const again = await createPaperWorkspace(user, { filename: "renamed.pdf", text: paperText });
  assert.equal(again.duplicate, true);
  assert.equal(again.paper.id, first.paper.id);
  assert.equal(again.paper.progress.pdfPage, 3, "the duplicate upload did not reset progress");
  assert.deepEqual(await select(pg, "select count(*)::int as n from public.paper_workspaces"), [{ n: 1 }]);
});

test("progress saves compare the revision: a stale tab conflicts, a repeat of the same save does not", async (t) => {
  await database(t);
  const { paper } = await createPaperWorkspace(user, { filename: "paper.pdf", text: paperText });
  const progress = { ...paper.progress, pdfPage: 2 };
  assert.equal((await saveWorkspaceProgress(user, paper.id, { expectedRevision: 0, progress })).revision, 1);
  const repeat = await saveWorkspaceProgress(user, paper.id, { expectedRevision: 0, progress });
  assert.equal(repeat.revision, 1, "the same progress at an old revision is already saved");
  await assert.rejects(saveWorkspaceProgress(user, paper.id, { expectedRevision: 0, progress: { ...progress, pdfPage: 9 } }), notFound("WORKSPACE_CONFLICT"));
  await assert.rejects(saveWorkspaceProgress(other, paper.id, { expectedRevision: 1, progress }), notFound("PAPER_NOT_FOUND"));
});

test("the library lists newest first in pages of 20 with a cursor, and counts every paper on the first page", async (t) => {
  const { pg } = await database(t);
  const ids: string[] = [];
  for (let index = 0; index < 23; index += 1) {
    const { paper } = await createPaperWorkspace(user, { filename: `paper-${index}.pdf`, text: `${paperText}\nCopy ${index}.` });
    ids.push(paper.id);
  }
  // Two papers share an update time, so the id breaks the tie.
  await pg.query("update public.paper_workspaces set updated_at = timestamptz '2026-12-01 00:00:00+00' + (row_number * interval '1 minute') from (select id as rid, row_number() over (order by id) as row_number from public.paper_workspaces) r where id = r.rid");
  await pg.query("update public.paper_workspaces set updated_at = (select updated_at from public.paper_workspaces where id = $1) where id = $2", [ids[0], ids[1]]);
  const expected = (await select<{ id: string }>(pg, "select id from public.paper_workspaces order by updated_at desc, id desc")).map(({ id }) => id);

  const first = await listPaperWorkspaces(user, null);
  assert.equal(first.papers.length, 20);
  assert.equal(first.totalPapers, 23);
  assert.ok(first.nextCursor);
  const second = await listPaperWorkspaces(user, first.nextCursor);
  assert.equal(second.papers.length, 3);
  assert.equal(second.nextCursor, null);
  assert.equal("totalPapers" in second, false);
  assert.deepEqual([...first.papers, ...second.papers].map(({ id }) => id), expected);
  assert.equal((await listPaperWorkspaces(other, null)).totalPapers, 0);
  await assert.rejects(listPaperWorkspaces(user, "not-a-cursor"), notFound("INVALID_CURSOR"));
});

test("an original PDF is saved from the request body, never overwritten, and read back", async (t) => {
  await database(t);
  const root = mkdtempSync(join(tmpdir(), "t0137-pdf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = createFileStore(root);
  const { paper } = await createPaperWorkspace(user, { filename: "paper.pdf", text: paperText });
  const upload = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://localhost/upload", { method: "POST", body, headers: { "content-type": "application/pdf", ...headers } });

  await assert.rejects(readOriginalPdf(user, paper.id, files), notFound("PDF_NOT_SAVED"));
  await assert.rejects(saveOriginalPdf(user, paper.id, upload("<html>not a pdf</html>"), files), notFound("INVALID_PDF"));
  await assert.rejects(saveOriginalPdf(user, paper.id, upload("%PDF-1.7", { "content-length": String(30 * 1024 * 1024) }), files), notFound("INVALID_PDF"));
  assert.deepEqual(await saveOriginalPdf(user, paper.id, upload("%PDF-1.7 first"), files), { hasPdf: true });
  assert.deepEqual(await saveOriginalPdf(user, paper.id, upload("%PDF-1.7 retry"), files), { hasPdf: true }, "a retried upload succeeds");
  assert.equal(new TextDecoder().decode(await readOriginalPdf(user, paper.id, files)), "%PDF-1.7 first", "the saved original is kept");
  assert.equal((await loadOwnedPaper(user, paper.id)).hasPdf, true);
  await assert.rejects(saveOriginalPdf(other, paper.id, upload("%PDF-1.7"), files), notFound("PAPER_NOT_FOUND"));
});

test("folders nest, rename, move and delete; placing a paper replaces its folder", async (t) => {
  const { pg } = await database(t);
  const { paper } = await createPaperWorkspace(user, { filename: "paper.pdf", text: paperText });
  const parent = await createFolder(user, { name: "Reading", parentId: null });
  const child = await createFolder(user, { name: "Week 1", parentId: parent.id });
  assert.equal(child.parentId, parent.id);

  const renamed = await updateFolder(user, child.id, { name: "Week one" });
  assert.deepEqual([renamed.name, renamed.parentId], ["Week one", parent.id], "renaming keeps the parent");
  const moved = await updateFolder(user, child.id, { parentId: null });
  assert.deepEqual([moved.name, moved.parentId], ["Week one", null], "moving keeps the name");

  await placePaper(user, { paperId: paper.id, folderId: parent.id });
  await placePaper(user, { paperId: paper.id, folderId: child.id });
  let library = await listFolderLibrary(user);
  assert.equal(library.folders.length, 2);
  assert.deepEqual(library.placements, [{ paperId: paper.id, folderId: child.id }]);

  await deleteFolder(user, child.id);
  library = await listFolderLibrary(user);
  assert.deepEqual(library.placements, [], "the paper is unfiled, not deleted");
  assert.deepEqual(await select(pg, "select count(*)::int as n from public.paper_workspaces"), [{ n: 1 }]);
  await assert.rejects(updateFolder(other, parent.id, { name: "Mine" }), notFound("FOLDER_NOT_FOUND"));
  await assert.rejects(placePaper(user, { paperId: paper.id, folderId: child.id }), notFound("FOLDER_NOT_FOUND"));
});

test("flags are saved once per item, updated in place, listed per section and deleted; only on owned items", async (t) => {
  const { pg } = await database(t);
  await seedUser(pg, other);
  const { paper } = await createPaperWorkspace(user, { filename: "paper.pdf", text: paperText });
  const sectionId = paper.sections[0].id;
  const target = { paperId: paper.id, sectionId, itemKind: "reader_answer", sourceId: "11111111-1111-4111-8111-111111111111", itemIndex: 0 };

  const saved = await saveFlag(user, { ...target, reason: "wrong", note: null });
  assert.equal(saved.reason, "wrong");
  const updated = await saveFlag(user, { ...target, reason: "confusing", note: "Unclear wording." });
  assert.deepEqual([updated.reason, updated.note], ["confusing", "Unclear wording."]);
  assert.equal((await listFlags(user, { paperId: paper.id, sectionId })).length, 1);

  await assert.rejects(saveFlag(other, { ...target, reason: "wrong", note: null }), notFound("FLAG_ITEM_NOT_FOUND"));
  await assert.rejects(saveFlag(user, { ...target, itemKind: "grading_feedback", reason: "wrong", note: null }), notFound("FLAG_ITEM_NOT_FOUND"));

  await deleteFlag(user, target);
  assert.deepEqual(await listFlags(user, { paperId: paper.id, sectionId }), []);
});

test("lesson figures and images are stored once and read back", async (t) => {
  await database(t);
  const store = createLessonFigureStore();
  const figures = [{ figureId: "F1", label: "Figure 1", caption: "A model.", images: [{ src: "x1.png", width: 10, height: null }], sectionTitle: "Method", sectionOccurrence: 1 }];
  assert.equal(await store.loadFigures("2401.12345v2"), null);
  await store.saveFigures("2401.12345v2", figures);
  await store.saveFigures("2401.12345v2", [{ ...figures[0], caption: "Second writer loses." }]);
  assert.deepEqual(await store.loadFigures("2401.12345v2"), figures);

  const image = { figureId: "F1", mimeType: "image/png" as const, base64: "iVBORw0KGgo=", bytes: 8 };
  await store.saveImage("2401.12345v2", image);
  await store.saveImage("2401.12345v2", { ...image, base64: "AAAA" });
  assert.deepEqual(await store.loadImages("2401.12345v2", ["F1", "F2"]), [image]);
});

test("a checkpoint challenge is claimed by exactly one request, finished only with its lease, and released", async (t) => {
  const { pg } = await database(t);
  const original = { score: 1, maxScore: 2, correctConcepts: ["Names the link"], missingConcepts: [], misconceptions: [], feedback: "You named the link; add more detail." };
  const [{ id: attemptId }] = await select<{ id: string }>(pg,
    `insert into public.question_attempts (owner_user_id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade)
     values ($1, 'paper', 'paper.pdf', 's1', 'Intro', 1, 'What is the main claim of the paper?', 'An answer.', $2::jsonb) returning id`, [user, JSON.stringify(original)]);
  const context: CheckpointChallengeContext = {
    attemptId, paperId: "paper", original, existing: null, question: "What is the main claim of the paper?", answer: "An answer.",
    rubric: ["Names the link", "Says how large it is"], section: { id: "s1", title: "Intro", order: 1, content: "Section text." },
  };
  const now = new Date();

  const results = await Promise.allSettled([
    claimCheckpointChallenge(context, user, "The grade missed my second point.", now, "aaaaaaaa-0000-4000-8000-000000000001"),
    claimCheckpointChallenge(context, user, "The grade missed my second point.", now, "aaaaaaaa-0000-4000-8000-000000000002"),
  ]);
  const won = results.filter((result) => result.status === "fulfilled");
  assert.equal(won.length, 1, "exactly one concurrent claim succeeds");
  const pending = (won[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof claimCheckpointChallenge>>>).value;

  // A release with someone else's lease changes nothing, so a new claim still finds the challenge in progress.
  await releaseCheckpointChallenge(context, user, { ...pending, leaseToken: "aaaaaaaa-0000-4000-8000-00000000000f" });
  await assert.rejects(claimCheckpointChallenge(context, user, "Again.", now, "aaaaaaaa-0000-4000-8000-000000000004"),
    (error: unknown) => (error as { code?: string }).code === "CHALLENGE_IN_PROGRESS");
  await releaseCheckpointChallenge(context, user, pending);
  const [{ grade }] = await select<{ grade: Record<string, unknown> }>(pg, "select grade from public.question_attempts where id = $1", [attemptId]);
  assert.equal(grade.score, 1, "the original grade is untouched");
  assert.equal(await claimCheckpointChallenge(context, user, "Second try after release.", now, "aaaaaaaa-0000-4000-8000-000000000003").then(() => "claimed"), "claimed");
});

test("AI usage reservations count toward the day and refuse past the limit", async (t) => {
  await database(t);
  const previous = { ...process.env };
  t.after(() => { process.env = previous; });
  Object.assign(process.env, { AI_ACCOUNT_MINUTE_LIMIT: "2", AI_ACCOUNT_DAY_LIMIT: "60", AI_PROJECT_MINUTE_LIMIT: "10", AI_PROJECT_DAY_LIMIT: "450" });
  assert.equal((await readDailyUsage(user)).used, 0);
  await reserveAiCall(user);
  await reserveAiCall(user);
  assert.deepEqual([(await readDailyUsage(user)).used, (await readDailyUsage(user)).remaining], [2, 58]);
  await assert.rejects(reserveAiCall(user), (error: unknown) => (error as Error).name === "AiUsageLimitedError");
});
