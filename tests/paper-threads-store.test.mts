/** T0083 (ported to PostgreSQL in T0137): a saved paper's lesson questions and research chats, on real tables. */
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import { loadPaperThreads } from "../src/lib/paper-threads-store.ts";
import { PaperThreadsSchema } from "../src/lib/paper-threads.ts";
import { addToLibrary, LOCAL_USER_ID, seedPaperVersion, seedUser, seedWorkspace, testDb, type TestDb } from "./test-db.mts";

const user = LOCAL_USER_ID;
const paperId = "a".repeat(64);
const on = { RESEARCH_WORKSPACE_ENABLED: "true" };

const sections = [{ id: "s1", title: "Intro", order: 1, content: "a" }, { id: "s2", title: "Method", order: 2, content: "b" }];
const progress = {
  sectionId: null, pdfPage: 1,
  sections: { s1: { stage: "PREVIEW", questionIndex: 0, activeView: "guide", guideId: null, questionSetId: null, answers: {},
    readerQuestions: [{ id: "00000000-0000-4000-8000-000000000001", askedAt: "2026-11-01T10:00:00.000Z", question: "why?", selection: null, context: null, answer: { answer: "Because.", paperEvidence: [], background: null, notInSection: false } }] } },
};
const arxivMetadata = { arxivId: "2401.12345", version: "v2", title: "T", authors: [], abstract: "", categories: [], urls: [], extractionMethod: "arxiv_html", fullTextAvailable: true };

/** A chat on the paper, with an optional first question, last asked at `updatedAt`. */
async function seedChat(t: TestDb, versionId: string, options: { title: string | null; updatedAt: string; firstQuestion?: string }): Promise<string> {
  const created = await t.db.rpc("create_conversation", { p_user_id: user, p_paper_version_ids: [versionId], p_title: options.title });
  assert.equal(created.error, null);
  const id = (created.data as Array<{ id: string }>)[0].id;
  await t.pg.query("update public.conversations set updated_at = $2 where id = $1", [id, options.updatedAt]);
  if (options.firstQuestion !== undefined) {
    await t.pg.query(
      `insert into public.messages (conversation_id, user_id, request_id, ordinal, mode, depth, question, status, error_code, completed_at)
       values ($1, $2, gen_random_uuid(), 1, 'ask', 'standard', $3, 'failed', 'TEST_FAILED', now())`,
      [id, user, options.firstQuestion],
    );
  }
  return id;
}

/** The workspace, the arXiv version in the library, a chat with a question and a titled chat without one. */
async function scenario(options: { metadata?: unknown; inLibrary?: boolean } = {}) {
  const t = await testDb();
  const metadata = "metadata" in options ? options.metadata : arxivMetadata;
  await seedWorkspace(t.pg, { id: paperId, sections, progress, paperMetadata: metadata });
  const versionId = await seedPaperVersion(t.db, "2401.12345", 2);
  await addToLibrary(t.db, user, versionId);
  const chatWith = await seedChat(t, versionId, { title: null, updatedAt: "2026-11-05T00:00:00Z", firstQuestion: "What is the main claim?" });
  const chatEmpty = await seedChat(t, versionId, { title: "Named but empty", updatedAt: "2026-11-04T00:00:00Z" });
  if (options.inLibrary === false) await t.pg.query("delete from public.library_items where user_id = $1", [user]);
  return { ...t, versionId, chatWith, chatEmpty };
}

test("own arXiv workspace lists lesson questions and non-empty chats, newest first", async (t) => {
  const s = await scenario();
  t.after(s.close);
  const result = await loadPaperThreads(s.db, user, paperId, on);
  PaperThreadsSchema.parse(result);
  assert.equal(result.lessonQuestions.length, 1);
  assert.equal(result.lessonQuestions[0].question, "why?");
  assert.deepEqual(result.research, { paperVersionId: s.versionId, chats: [{ conversationId: s.chatWith, label: "What is the main claim?", updatedAt: "2026-11-05T00:00:00+00:00" }] });
});

test("a titled chat keeps its title; chats are ordered by last question", async (t) => {
  const s = await scenario();
  t.after(s.close);
  await s.pg.query(
    `insert into public.messages (conversation_id, user_id, request_id, ordinal, mode, depth, question, status, error_code, completed_at)
     values ($1, $2, gen_random_uuid(), 1, 'ask', 'standard', 'r', 'failed', 'TEST_FAILED', now())`,
    [s.chatEmpty, user],
  );
  const result = await loadPaperThreads(s.db, user, paperId, on);
  assert.deepEqual(result.research?.chats.map(({ label }) => label), ["What is the main claim?", "Named but empty"]);
});

test("at most 20 chats are listed", async (t) => {
  const s = await scenario();
  t.after(s.close);
  for (let index = 0; index < 22; index += 1) {
    await seedChat(s, s.versionId, { title: null, updatedAt: `2026-10-${String(index + 1).padStart(2, "0")}T00:00:00Z`, firstQuestion: `q${index}` });
  }
  const result = await loadPaperThreads(s.db, user, paperId, on);
  assert.equal(result.research?.chats.length, 19, "20 fetched, the empty one dropped");
  assert.equal(result.research?.chats[0].conversationId, s.chatWith);
});

test("flag off: research is null", async (t) => {
  const s = await scenario();
  t.after(s.close);
  const result = await loadPaperThreads(s.db, user, paperId, { RESEARCH_WORKSPACE_ENABLED: "false" });
  assert.equal(result.research, null);
  assert.equal(result.lessonQuestions.length, 1);
});

test("no arxivId or version in metadata: research is null, lesson questions remain", async (t) => {
  for (const metadata of [undefined, null, { ...arxivMetadata, arxivId: undefined }, { ...arxivMetadata, version: undefined }]) {
    const s = await scenario({ metadata });
    t.after(s.close);
    const result = await loadPaperThreads(s.db, user, paperId, on);
    assert.equal(result.research, null);
    assert.equal(result.lessonQuestions.length, 1);
  }
});

test("a version outside the caller's library gives research null", async (t) => {
  const s = await scenario({ inLibrary: false });
  t.after(s.close);
  assert.equal((await loadPaperThreads(s.db, user, paperId, on)).research, null);
});

test("another user's paper and malformed ids are not found", async (t) => {
  const s = await scenario();
  t.after(s.close);
  const other = await seedUser(s.pg, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  const notFound = (error: unknown) => error instanceof WorkspaceError && error.code === "PAPER_NOT_FOUND" && error.status === 404;
  await assert.rejects(loadPaperThreads(s.db, other, paperId, on), notFound);
  await assert.rejects(loadPaperThreads(s.db, user, "../x", on), notFound);
});
