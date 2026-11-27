import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import { loadPaperThreads } from "../src/lib/paper-threads-store.ts";
import { PaperThreadsSchema } from "../src/lib/paper-threads.ts";

const user = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const paperId = "a".repeat(64);
const versionId = "22222222-2222-4222-8222-222222222222";
const chatWith = "33333333-3333-4333-8333-333333333333";
const chatEmpty = "44444444-4444-4444-8444-444444444444";
const on = { RESEARCH_WORKSPACE_ENABLED: "true" };

type Recorded = { method: string; path: string; query: string };

function fakeClient(respond: (request: Recorded) => unknown) {
  const requests: Recorded[] = [];
  const client = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const recorded = { method: request.method, path: url.pathname, query: decodeURIComponent(url.search) };
      requests.push(recorded);
      const body = respond(recorded);
      return new Response(JSON.stringify(body ?? []), { status: 200, headers: { "content-type": "application/json" } });
    } },
  });
  return { client, requests };
}

const sections = [{ id: "s1", title: "Intro", order: 1, content: "a" }, { id: "s2", title: "Method", order: 2, content: "b" }];
const progress = {
  sectionId: null, pdfPage: 1,
  sections: { s1: { stage: "PREVIEW", questionIndex: 0, activeView: "guide", guideId: null, questionSetId: null, answers: {},
    readerQuestions: [{ id: "00000000-0000-4000-8000-000000000001", askedAt: "2026-11-01T10:00:00.000Z", question: "why?", selection: null, context: null, answer: { answer: "Because.", paperEvidence: [], background: null, notInSection: false } }] } },
};
const workspace = (metadata: unknown) => ({ sections, progress, paper_metadata: metadata });
const arxivMetadata = { arxivId: "2401.12345", version: "v2", title: "T", authors: [], abstract: "", categories: [], urls: [], extractionMethod: "arxiv_html", fullTextAvailable: true };

function database(options: { metadata?: unknown; inLibrary?: boolean; owner?: boolean } = {}) {
  const { inLibrary = true, owner = true } = options;
  const metadata = "metadata" in options ? options.metadata : arxivMetadata;
  return ({ path }: Recorded): unknown => {
    switch (path) {
      case "/rest/v1/paper_workspaces": return owner ? workspace(metadata) : null;
      case "/rest/v1/paper_versions": return [{ id: versionId }];
      case "/rest/v1/library_items": return inLibrary ? [{ paper_version_id: versionId }] : [];
      case "/rest/v1/conversations": return [
        { id: chatWith, title: null, updated_at: "2026-11-05T00:00:00Z" },
        { id: chatEmpty, title: "Named but empty", updated_at: "2026-11-04T00:00:00Z" },
      ];
      case "/rest/v1/messages": return [{ conversation_id: chatWith, ordinal: 1, question: "What is the main claim?" }];
      default: return { message: "unexpected" };
    }
  };
}

const paths = (requests: Recorded[]) => requests.map(({ path }) => path.replace("/rest/v1/", ""));

test("own arXiv workspace lists lesson questions and non-empty chats", async () => {
  const { client, requests } = fakeClient(database());
  const result = await loadPaperThreads(client, user, paperId, on);
  PaperThreadsSchema.parse(result);
  assert.equal(result.lessonQuestions.length, 1);
  assert.equal(result.lessonQuestions[0].question, "why?");
  assert.deepEqual(result.research, { paperVersionId: versionId, chats: [{ conversationId: chatWith, label: "What is the main claim?", updatedAt: "2026-11-05T00:00:00Z" }] });
  const conversations = requests.find(({ path }) => path.endsWith("/conversations"));
  assert.ok(conversations?.query.includes(`user_id=eq.${user}`));
  assert.ok(conversations?.query.includes("limit=20"));
  assert.ok(conversations?.query.includes("order=updated_at.desc,id.desc"));
});

test("a titled chat keeps its title", async () => {
  const respond = database();
  const { client } = fakeClient((request) => request.path.endsWith("/messages")
    ? [{ conversation_id: chatWith, ordinal: 1, question: "q" }, { conversation_id: chatEmpty, ordinal: 1, question: "r" }] : respond(request));
  const result = await loadPaperThreads(client, user, paperId, on);
  assert.deepEqual(result.research?.chats.map(({ label }) => label), ["q", "Named but empty"]);
});

test("flag off: research is null and no research table is queried", async () => {
  const { client, requests } = fakeClient(database());
  const result = await loadPaperThreads(client, user, paperId, {});
  assert.equal(result.research, null);
  assert.equal(result.lessonQuestions.length, 1);
  assert.deepEqual(paths(requests), ["paper_workspaces"]);
});

test("no arxivId or version in metadata: research is null, lesson questions remain", async () => {
  for (const metadata of [undefined, null, { ...arxivMetadata, arxivId: undefined }, { ...arxivMetadata, version: undefined }]) {
    const { client, requests } = fakeClient(database({ metadata }));
    const result = await loadPaperThreads(client, user, paperId, on);
    assert.equal(result.research, null);
    assert.equal(result.lessonQuestions.length, 1);
    assert.deepEqual(paths(requests), ["paper_workspaces"]);
  }
});

test("a version outside the caller's library gives research null", async () => {
  const { client, requests } = fakeClient(database({ inLibrary: false }));
  const result = await loadPaperThreads(client, user, paperId, on);
  assert.equal(result.research, null);
  assert.ok(!paths(requests).includes("conversations"));
  const library = requests.find(({ path }) => path.endsWith("/library_items"));
  assert.ok(library?.query.includes(`user_id=eq.${user}`));
});

test("another user's paper and malformed ids reject before any research query", async () => {
  const other = fakeClient(database({ owner: false }));
  await assert.rejects(loadPaperThreads(other.client, user, paperId, on),
    (error: unknown) => error instanceof WorkspaceError && error.code === "PAPER_NOT_FOUND" && error.status === 404);
  assert.deepEqual(paths(other.requests), ["paper_workspaces"]);
  assert.ok(other.requests[0].query.includes(`user_id=eq.${user}`));
  assert.ok(other.requests[0].query.includes(`id=eq.${paperId}`));
  const bad = fakeClient(database());
  await assert.rejects(loadPaperThreads(bad.client, user, "../x", on),
    (error: unknown) => error instanceof WorkspaceError && error.status === 404);
  assert.equal(bad.requests.length, 0);
});
