import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { deleteOwnedPaper, originalPdfPath } from "../src/lib/paper-deletion.ts";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";

const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const paperId = "a".repeat(64);

type Recorded = { method: string; path: string; params: URLSearchParams; body: string };
type Responder = (request: Recorded) => Response;

function fakeClient(respond: Responder) {
  const requests: Recorded[] = [];
  const client = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const recorded = { method: request.method, path: url.pathname, params: url.searchParams, body: request.body ? await request.text() : "" };
      requests.push(recorded);
      return respond(recorded);
    } },
  });
  return { client, requests };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

/** A healthy database: the paper exists for its owner and every delete succeeds. */
const healthy: Responder = ({ method, path }) => {
  if (method === "GET" && path === "/rest/v1/paper_workspaces") return json([{ id: paperId, pdf_path: originalPdfPath(ownerId, paperId) }]);
  if (method === "DELETE" && path === "/storage/v1/object/paper-originals") return json([{ name: originalPdfPath(ownerId, paperId) }]);
  if (method === "DELETE") return new Response(null, { status: 204, headers: { "content-range": "*/1" } });
  return json({ message: "unexpected request" }, 500);
};

test("the stored PDF path is scoped to the owner and paper", () => {
  assert.equal(originalPdfPath(ownerId, paperId), `${ownerId}/${paperId}/original.pdf`);
});

test("deletes the stored PDF, then the paper's attempts, then the workspace row, each filtered by the owner", async () => {
  const { client, requests } = fakeClient(healthy);
  await deleteOwnedPaper(client, ownerId, paperId);

  assert.deepEqual(requests.map(({ method, path }) => `${method} ${path}`), [
    "GET /rest/v1/paper_workspaces",
    "DELETE /storage/v1/object/paper-originals",
    "DELETE /rest/v1/question_attempts",
    "DELETE /rest/v1/paper_workspaces",
  ]);
  const [lookup, storage, attempts, workspace] = requests;
  assert.equal(lookup.params.get("user_id"), `eq.${ownerId}`);
  assert.equal(lookup.params.get("id"), `eq.${paperId}`);
  assert.deepEqual(JSON.parse(storage.body), { prefixes: [`${ownerId}/${paperId}/original.pdf`] });
  assert.equal(attempts.params.get("owner_user_id"), `eq.${ownerId}`);
  assert.equal(attempts.params.get("paper_id"), `eq.${paperId}`);
  assert.equal(workspace.params.get("user_id"), `eq.${ownerId}`);
  assert.equal(workspace.params.get("id"), `eq.${paperId}`);
});

test("removes the canonical PDF path even when the row records no PDF, so an unfinished upload is not left behind", async () => {
  const { client, requests } = fakeClient((request) => request.method === "GET"
    ? json([{ id: paperId, pdf_path: null }])
    : request.path.startsWith("/storage/") ? json([]) : healthy(request));
  await deleteOwnedPaper(client, ownerId, paperId);
  assert.ok(requests.some(({ method, path }) => method === "DELETE" && path === "/storage/v1/object/paper-originals"));
});

test("another user's paper, or a paper that does not exist, returns 404 and deletes nothing", async () => {
  const { client, requests } = fakeClient((request) => request.method === "GET" ? json([]) : healthy(request));
  await assert.rejects(deleteOwnedPaper(client, ownerId, paperId), (error: unknown) =>
    error instanceof WorkspaceError && error.status === 404 && error.code === "PAPER_NOT_FOUND");
  assert.deepEqual(requests.map(({ method }) => method), ["GET"]);
});

test("a malformed paper ID returns 404 without querying", async () => {
  const { client, requests } = fakeClient(healthy);
  await assert.rejects(deleteOwnedPaper(client, ownerId, "../other-user"), (error: unknown) => error instanceof WorkspaceError && error.status === 404);
  assert.equal(requests.length, 0);
});

test("a Storage failure keeps the paper and its attempts, and reports a retryable error", async () => {
  const { client, requests } = fakeClient((request) => request.path.startsWith("/storage/") ? json({ statusCode: "500", error: "storage down", message: "storage down" }, 500) : healthy(request));
  await assert.rejects(deleteOwnedPaper(client, ownerId, paperId), (error: unknown) =>
    error instanceof WorkspaceError && error.status === 503 && error.code === "PAPER_PDF_DELETE_FAILED");
  assert.equal(requests.some(({ path }) => path.startsWith("/rest/v1/question_attempts")), false);
  assert.equal(requests.some(({ method, path }) => method === "DELETE" && path === "/rest/v1/paper_workspaces"), false);
});

test("a failed attempt deletion keeps the workspace row so the deletion can be retried", async () => {
  const { client, requests } = fakeClient((request) => request.path === "/rest/v1/question_attempts" ? json({ message: "database unavailable" }, 503) : healthy(request));
  await assert.rejects(deleteOwnedPaper(client, ownerId, paperId));
  assert.equal(requests.some(({ method, path }) => method === "DELETE" && path === "/rest/v1/paper_workspaces"), false);
});

test("a failed workspace deletion is not reported as success", async () => {
  const { client } = fakeClient((request) => request.method === "DELETE" && request.path === "/rest/v1/paper_workspaces" ? json({ message: "database unavailable" }, 503) : healthy(request));
  await assert.rejects(deleteOwnedPaper(client, ownerId, paperId));
});
