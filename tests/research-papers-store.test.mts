import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { WorkspaceError } from "../src/lib/paper-workspaces-http.ts";
import {
  LIBRARY_PAGE_SIZE, MAX_SCOPE_VERSIONS, PaperVersionInputSchema, addLibraryItem, authorizePaperScope,
  decodeLibraryCursor, encodeLibraryCursor, filterAuthorizedVersions, listLibrary, paperVersionSummaryFromRow,
  requirePaperScope, upsertPaper, upsertPaperVersion,
} from "../src/lib/research/papers-store.ts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const paperId = "11111111-1111-4111-8111-111111111111";
const versionA = "22222222-2222-4222-8222-222222222222";
const versionB = "33333333-3333-4333-8333-333333333333";
const indexA = "44444444-4444-4444-8444-444444444444";

type Recorded = { method: string; path: string; body: unknown };
type Responder = (request: Recorded) => Response;

function fakeClient(respond: Responder) {
  const requests: Recorded[] = [];
  const client = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const text = request.body ? await request.text() : "";
      const recorded = { method: request.method, path: new URL(request.url).pathname, body: text ? JSON.parse(text) : null };
      requests.push(recorded);
      return respond(recorded);
    } },
  });
  return { client, requests };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const unexpected: Responder = () => json({ message: "unexpected request" }, 500);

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

test("upsertPaperVersion rejects invalid metadata before any database request", async () => {
  const { client, requests } = fakeClient(unexpected);
  await rejectsWith(upsertPaperVersion(client, { ...validInput, arxivId: "not an id" }), "INVALID_PAPER_VERSION", 400);
  assert.equal(requests.length, 0);
});

test("upsertPaperVersion calls the get-or-create function and maps the row to the contract summary", async () => {
  const { client, requests } = fakeClient(({ path }) =>
    path === "/rest/v1/rpc/get_or_create_paper_version" ? json([{ id: versionA, paper_id: paperId, created: false, ...versionColumns() }]) : unexpected({ method: "", path, body: null }));
  const stored = await upsertPaperVersion(client, validInput);

  assert.deepEqual(stored, {
    paperId, created: false,
    summary: { id: versionA, arxivId: "2401.12345", version: 2, title: "A Paper", status: "pending", readable: false, askable: false },
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.deepEqual(requests[0].body, {
    p_arxiv_id: "2401.12345", p_version: 2, p_title: "A Paper", p_authors: ["A. Author", "B. Author"], p_abstract: "We study things.",
    p_categories: [], p_license_url: "http://creativecommons.org/licenses/by/4.0/", p_submitted_at: "2024-01-22T18:00:00Z",
    p_metadata: { primaryCategory: "cs.LG" },
  });
});

test("upsertPaperVersion fails loudly when the function does not return exactly one row", async () => {
  const { client } = fakeClient(() => json([]));
  await assert.rejects(upsertPaperVersion(client, validInput));
});

test("upsertPaper validates the arXiv ID and returns the paper UUID", async () => {
  const { client, requests } = fakeClient(({ path, body }) => {
    assert.equal(path, "/rest/v1/rpc/get_or_create_paper");
    assert.deepEqual(body, { p_arxiv_id: "2401.12345" });
    return json(paperId);
  });
  assert.equal(await upsertPaper(client, "2401.12345"), paperId);
  await rejectsWith(upsertPaper(client, "2401.12345v1"), "INVALID_ARXIV_ID", 400);
  assert.equal(requests.length, 1);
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

test("addLibraryItem returns the added item and treats a missing version as not found", async () => {
  const addedAt = "2026-11-17T12:00:00.123456+00:00";
  let rows: unknown[] = [{ paper_version_id: versionA, added_at: addedAt, created: true }];
  const { client, requests } = fakeClient(({ path, body }) => {
    assert.equal(path, "/rest/v1/rpc/add_library_item");
    assert.deepEqual(body, { p_user_id: userA, p_paper_version_id: versionA });
    return json(rows);
  });
  assert.deepEqual(await addLibraryItem(client, userA, versionA), { paperVersionId: versionA, addedAt, created: true });
  rows = [];
  await rejectsWith(addLibraryItem(client, userA, versionA), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(addLibraryItem(client, userA, "not-a-uuid"), "PAPER_VERSION_NOT_FOUND", 404);
  assert.equal(requests.length, 2);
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

test("listLibrary returns a page of entries and a cursor from the last item when more rows exist", async () => {
  const rows = Array.from({ length: LIBRARY_PAGE_SIZE + 1 }, (_, i) => ({
    paper_version_id: `22222222-2222-4222-8222-${String(i).padStart(12, "0")}`, added_at: `2026-11-17T12:00:${String(59 - i).padStart(2, "0")}.000001+00:00`,
    last_opened_at: null, workspace_id: i === 0 ? "a".repeat(64) : null, ...versionColumns({ has_pdf: i === 0 }),
  }));
  const { client, requests } = fakeClient(({ body }) => {
    const params = body as Record<string, unknown>;
    return json(params.p_before_added_at === null ? rows : rows.slice(0, 3));
  });

  const first = await listLibrary(client, userA, null);
  assert.equal(first.items.length, LIBRARY_PAGE_SIZE);
  assert.deepEqual(first.items[0], {
    paper: { id: rows[0].paper_version_id, arxivId: "2401.12345", version: 2, title: "A Paper", status: "pending", readable: true, askable: false },
    addedAt: rows[0].added_at, lastOpenedAt: null, workspaceId: "a".repeat(64),
  });
  assert.ok(first.nextCursor);
  assert.deepEqual(requests[0].body, { p_user_id: userA, p_limit: LIBRARY_PAGE_SIZE + 1, p_before_added_at: null, p_before_paper_version_id: null });

  const second = await listLibrary(client, userA, first.nextCursor);
  const last = rows[LIBRARY_PAGE_SIZE - 1];
  assert.deepEqual(requests[1].body, { p_user_id: userA, p_limit: LIBRARY_PAGE_SIZE + 1, p_before_added_at: last.added_at, p_before_paper_version_id: last.paper_version_id });
  assert.equal(second.items.length, 3);
  assert.equal(second.nextCursor, null);
});

test("listLibrary rejects a tampered cursor before any database request", async () => {
  const { client, requests } = fakeClient(unexpected);
  await rejectsWith(listLibrary(client, userA, "tampered"), "INVALID_CURSOR", 400);
  assert.equal(requests.length, 0);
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

/** An in-memory stand-in for authorize_paper_scope over two accounts' libraries. */
function libraryDatabase() {
  const library = [
    { user_id: userA, paper_version_id: versionA, active_index_version_id: indexA },
    { user_id: userB, paper_version_id: versionB, active_index_version_id: null },
  ];
  return fakeClient(({ path, body }) => {
    if (path !== "/rest/v1/rpc/authorize_paper_scope") return unexpected({ method: "", path, body });
    const { p_user_id: userId, p_paper_version_ids: ids } = body as { p_user_id: string; p_paper_version_ids: string[] };
    return json(library.filter((row) => row.user_id === userId && ids.includes(row.paper_version_id))
      .map(({ paper_version_id, active_index_version_id }) => ({ paper_version_id, active_index_version_id })));
  });
}

test("authorizePaperScope: another account's version is not authorized", async () => {
  const { client } = libraryDatabase();
  assert.deepEqual(await authorizePaperScope(client, userA, [versionA, versionB]), [{ paperVersionId: versionA, activeIndexVersionId: indexA }]);
  assert.deepEqual(await authorizePaperScope(client, userB, [versionA]), []);
  assert.deepEqual(await authorizePaperScope(client, userB, [versionB]), [{ paperVersionId: versionB, activeIndexVersionId: null }]);
});

test("authorizePaperScope drops a response row that was never requested", async () => {
  const { client } = fakeClient(() => json([
    { paper_version_id: versionA, active_index_version_id: indexA },
    { paper_version_id: versionB, active_index_version_id: null },
  ]));
  assert.deepEqual(await authorizePaperScope(client, userA, [versionA]), [{ paperVersionId: versionA, activeIndexVersionId: indexA }]);
});

test("authorizePaperScope filters malformed and duplicate IDs and bounds the request", async () => {
  const { client, requests } = libraryDatabase();
  assert.deepEqual(await authorizePaperScope(client, userA, ["not-a-uuid", versionA, versionA]), [{ paperVersionId: versionA, activeIndexVersionId: indexA }]);
  assert.deepEqual((requests[0].body as { p_paper_version_ids: string[] }).p_paper_version_ids, [versionA]);

  assert.deepEqual(await authorizePaperScope(client, userA, []), []);
  assert.deepEqual(await authorizePaperScope(client, userA, ["not-a-uuid"]), []);
  assert.deepEqual(await authorizePaperScope(client, "not-a-uuid", [versionA]), []);
  assert.equal(requests.length, 1);

  const many = Array.from({ length: MAX_SCOPE_VERSIONS + 1 }, (_, i) => `77777777-7777-4777-8777-${String(i).padStart(12, "0")}`);
  await rejectsWith(authorizePaperScope(client, userA, many), "TOO_MANY_PAPERS", 400);
  assert.equal(requests.length, 1);
});

test("requirePaperScope answers 404 unless every requested version is in the caller's library", async () => {
  const { client } = libraryDatabase();
  assert.deepEqual(await requirePaperScope(client, userA, [versionA]), [{ paperVersionId: versionA, activeIndexVersionId: indexA }]);
  await rejectsWith(requirePaperScope(client, userA, [versionA, versionB]), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(requirePaperScope(client, userB, [versionA]), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(requirePaperScope(client, userA, [versionA, "not-a-uuid"]), "PAPER_VERSION_NOT_FOUND", 404);
  await rejectsWith(requirePaperScope(client, userA, []), "PAPER_VERSION_NOT_FOUND", 404);
});
