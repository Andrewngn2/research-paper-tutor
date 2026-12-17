/**
 * An in-memory stand-in for the Supabase Data API surface that the T0044 research routes and the resolve step use:
 * the T0042/T0043 SQL functions (mirroring their documented semantics) and plain table reads and writes with the
 * PostgREST filters these modules send (eq, in, gte, lt, lte, is, or, order, limit). Unique keys that matter for
 * convergence are enforced: `papers.arxiv_id`, `paper_versions (paper_id, version)`, `library_items (user, version)`,
 * `ingestion_job_requests (job, user)` and the active `ingestion_jobs.pipeline_key` (409 / 23505 on update).
 *
 * T0045 adds `source_files` inserts (insert-if-absent on `(paper_version_id, kind)`) and a fake Storage API for the
 * private `paper-sources` bucket: upload with `x-upsert: false` (an existing path answers like Supabase, 400 with
 * statusCode "409"), object info for `exists()` (T0121: storage-js 2.119 reads `object/info` instead of sending HEAD), and
 * signed URLs. The bucket's size and MIME limits are enforced.
 *
 * T0046 adds object downloads (GET; a missing object answers 400 with statusCode "404", like Supabase), the
 * document tables, and `insert_document_build` (one build per (version, builder version, PDF source); a ready or
 * retired build is returned unchanged, a building or failed one is replaced). Element rows use the table's column names
 * (`section_path`, `pdf_spans`, ...).
 *
 * T0047 adds the chunk tables and `insert_chunk_set` (one set per (build, chunker version); a ready or retired set is
 * returned unchanged, a building or failed one is replaced; the build must be ready; a chunk without provenance is
 * rejected like the SQL trigger rejects it, with 23514). `order` compares numbers numerically.
 *
 * T0048 adds `embedding_spaces` (seeded with `gemini-embedding-2@768`), `index_versions`, `chunk_embeddings` and the
 * functions `ensure_index_version`, `list_missing_chunk_embeddings`, `insert_chunk_embeddings`, `validate_index_version`,
 * `publish_index_version` (compare-and-set; the ready check mirrors the trigger and answers 23514) and
 * `reserve_embedding_usage` (every call recorded; answers come from `embedReservations.respond`, default 0), and the
 * `defer` outcome of `fail_ingestion_step`. Embeddings are stored as number arrays.
 *
 * The SQL itself is verified on a real PostgreSQL (docs/verification/T0042.md, T0043.md, T0044.md); this fake only
 * lets the route logic run end to end without a database. Not a test file (the runner loads tests/*.test.mts).
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type Row = Record<string, unknown>;
export type Recorded = { method: string; path: string; params: URLSearchParams; body: unknown };
export type StoredObject = { bytes: Uint8Array; contentType: string };
export type StorageCall = { method: string; path: string; upsert: string | null; expiresIn?: unknown };
/** The bucket as T0042 creates it: private, 50 MiB, PDF and HTML only. */
const BUCKET_LIMITS: Readonly<Record<string, { maxBytes: number; types: readonly string[] }>> = {
  "paper-sources": { maxBytes: 52_428_800, types: ["application/pdf", "text/html"] },
};
type Tables = {
  papers: Row[]; paper_versions: Row[]; source_files: Row[]; library_items: Row[]; ingestion_jobs: Row[]; ingestion_job_requests: Row[];
  document_builds: Row[]; document_pages: Row[]; document_elements: Row[]; element_relations: Row[];
  chunk_sets: Row[]; chunks: Row[]; chunk_elements: Row[];
  embedding_spaces: Row[]; index_versions: Row[]; chunk_embeddings: Row[];
};

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(value === undefined ? "" : JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
const ACTIVE = new Set(["queued", "running"]);
const nowIso = () => new Date().toISOString();

function splitTopLevel(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of value) {
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (character === "," && depth === 0) { parts.push(current); current = ""; continue; }
    current += character;
  }
  if (current) parts.push(current);
  return parts;
}

function compare(left: unknown, right: string): number {
  const numeric = typeof left === "number" && /^-?\d+(\.\d+)?$/.test(right);
  if (numeric) return left - Number(right);
  return Date.parse(String(left)) - Date.parse(right);
}

function matches(row: Row, column: string, expression: string): boolean {
  const dot = expression.indexOf(".");
  const operator = expression.slice(0, dot);
  const value = expression.slice(dot + 1);
  const cell = row[column];
  switch (operator) {
    case "eq": return cell !== null && cell !== undefined && String(cell) === value;
    case "neq": return String(cell) !== value;
    case "is": return value === "null" ? cell === null || cell === undefined : String(cell) === value;
    case "in": return value.slice(1, -1).split(",").map((item) => item.replace(/^"|"$/g, "")).includes(String(cell));
    case "gte": return cell !== null && compare(cell, value) >= 0;
    case "gt": return cell !== null && compare(cell, value) > 0;
    case "lte": return cell !== null && compare(cell, value) <= 0;
    case "lt": return cell !== null && compare(cell, value) < 0;
    default: throw new Error(`fake: unsupported operator ${operator}`);
  }
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function filterRows(rows: Row[], params: URLSearchParams): Row[] {
  return rows.filter((row) => {
    for (const [key, expression] of params) {
      if (RESERVED.has(key)) continue;
      if (key === "or") {
        const alternatives = splitTopLevel(expression.slice(1, -1));
        const any = alternatives.some((alternative) => {
          const [column, ...rest] = alternative.split(".");
          return matches(row, column, rest.join("."));
        });
        if (!any) return false;
        continue;
      }
      if (!matches(row, key, expression)) return false;
    }
    return true;
  });
}

function project(row: Row, select: string | null): Row {
  if (!select || select === "*") return { ...row };
  const result: Row = {};
  for (const column of select.split(",")) result[column] = row[column];
  return result;
}

export function fakeResearchDb() {
  const tables: Tables = {
    papers: [], paper_versions: [], source_files: [], library_items: [], ingestion_jobs: [], ingestion_job_requests: [],
    document_builds: [], document_pages: [], document_elements: [], element_relations: [],
    chunk_sets: [], chunks: [], chunk_elements: [],
    embedding_spaces: [{ id: "gemini-embedding-2@768", provider: "gemini", model: "gemini-embedding-2", dimensions: 768, normalized: true, status: "active" }],
    index_versions: [], chunk_embeddings: [],
  };
  /** Set to make the next insert_document_build calls fail like a database error. */
  const buildFault: { remaining: number } = { remaining: 0 };
  /** Set to make the next insert_chunk_set calls fail like a database error (a statement timeout unless `code` is set). */
  const chunkFault: { remaining: number; code?: string } = { remaining: 0 };
  /** Set to make the next insert_chunk_embeddings calls fail like a database error (a statement timeout unless `code` is set). */
  const embeddingFault: { remaining: number; code?: string } = { remaining: 0 };
  /** reserve_embedding_usage: every call's item count, and the answer (0 = reserved, n = retry after n seconds). */
  const embedReservations: { calls: number[]; respond: (items: number) => number } = { calls: [], respond: () => 0 };
  const requests: Recorded[] = [];
  const gateCalls: string[] = [];

  const paperById = (id: unknown) => tables.papers.find((paper) => paper["id"] === id);
  const versionById = (id: unknown) => tables.paper_versions.find((version) => version["id"] === id);
  const hasPdf = (versionId: unknown) => tables.source_files.some((file) => file["paper_version_id"] === versionId && file["kind"] === "pdf");
  const jobById = (id: unknown) => tables.ingestion_jobs.find((job) => job["id"] === id);

  function getOrCreatePaper(arxivId: string): string {
    const existing = tables.papers.find((paper) => paper["arxiv_id"] === arxivId);
    if (existing) return String(existing["id"]);
    const id = randomUUID();
    tables.papers.push({ id, arxiv_id: arxivId, latest_known_version: null, metadata_checked_at: null, created_at: nowIso() });
    return id;
  }

  function removeChunkSet(id: unknown): void {
    const chunkIds = new Set(tables.chunks.filter((chunk) => chunk["chunk_set_id"] === id).map((chunk) => chunk["id"]));
    tables.chunk_elements = tables.chunk_elements.filter((row) => !chunkIds.has(row["chunk_id"]));
    tables.chunks = tables.chunks.filter((chunk) => chunk["chunk_set_id"] !== id);
    tables.chunk_sets = tables.chunk_sets.filter((set) => set["id"] !== id);
  }

  function versionResult(version: Row, created: boolean): Row {
    const paper = paperById(version["paper_id"]);
    return {
      id: version["id"], paper_id: version["paper_id"], arxiv_id: paper?.["arxiv_id"], version: version["version"], title: version["title"],
      status: version["status"], has_pdf: hasPdf(version["id"]), active_index_version_id: version["active_index_version_id"], created,
    };
  }

  function addLibraryItem(userId: unknown, versionId: unknown): Row[] {
    const version = versionById(versionId);
    if (!version) return [];
    const existing = tables.library_items.find((item) => item["user_id"] === userId && item["paper_version_id"] === versionId);
    if (existing) return [{ paper_version_id: versionId, added_at: existing["added_at"], created: false }];
    const addedAt = nowIso();
    tables.library_items.push({ user_id: userId, paper_version_id: versionId, paper_id: version["paper_id"], workspace_id: null, added_at: addedAt, last_opened_at: null });
    return [{ paper_version_id: versionId, added_at: addedAt, created: true }];
  }

  /** Mirrors the source_files checks of the T0042 migration that matter here, and its unique (version, kind). */
  function insertSourceFile(row: Row): void {
    const sha = String(row["sha256"]);
    const path = String(row["storage_path"]);
    const size = Number(row["byte_size"]);
    if (!/^[a-f0-9]{64}$/.test(sha) || !path.startsWith(`sha256/${sha.slice(0, 2)}/${sha}.`) || !/^https:\/\//.test(String(row["fetched_url"]))) {
      throw new Error("fake: source_files check violation");
    }
    if (!(size >= 1 && size <= 52_428_800) || !["pdf", "html", "eprint"].includes(String(row["kind"])) || !versionById(row["paper_version_id"])) {
      throw new Error("fake: source_files check violation");
    }
    if (tables.source_files.some((file) => file["paper_version_id"] === row["paper_version_id"] && file["kind"] === row["kind"])) return;
    tables.source_files.push({ id: randomUUID(), ...row, fetched_at: nowIso() });
  }

  function attach(jobId: unknown, userId: unknown): void {
    if (!tables.ingestion_job_requests.some((request) => request["job_id"] === jobId && request["user_id"] === userId)) {
      tables.ingestion_job_requests.push({ job_id: jobId, user_id: userId, created_at: nowIso() });
    }
  }

  const indexById = (id: unknown) => tables.index_versions.find((row) => row["id"] === id);
  const embeddable = (setId: unknown) => tables.chunks.filter((chunk) => chunk["chunk_set_id"] === setId && chunk["level"] === "child" && chunk["kind"] !== "reference");
  const embeddingOf = (chunkId: unknown, spaceId: unknown) => tables.chunk_embeddings.find((row) => row["chunk_id"] === chunkId && row["embedding_space_id"] === spaceId);
  const missingOf = (index: Row) => embeddable(index["chunk_set_id"]).filter((chunk) => !embeddingOf(chunk["id"], index["embedding_space_id"]));

  /** Mirrors index_version_problems() for what the fake stores (provenance is checked when a set is stored). */
  function indexProblems(index: Row): string[] {
    const set = tables.chunk_sets.find((row) => row["id"] === index["chunk_set_id"]);
    const problems: string[] = [];
    if (set?.["status"] !== "ready") problems.push(`the chunk set is ${String(set?.["status"])}`);
    const children = tables.chunks.filter((chunk) => chunk["chunk_set_id"] === index["chunk_set_id"] && chunk["level"] === "child");
    if (set && set["chunk_count"] !== children.length) problems.push("chunk_count differs");
    const inChild = new Set(tables.chunk_elements.filter((row) => children.some((chunk) => chunk["id"] === row["chunk_id"])).map((row) => row["element_id"]));
    for (const element of tables.document_elements) {
      if (element["build_id"] !== index["build_id"] || ["title", "heading", "other"].includes(String(element["kind"])) || !/[A-Za-z0-9]/.test(String(element["text"]))) continue;
      if (!inChild.has(element["id"])) problems.push(`element ${String(element["id"])} is in no child chunk`);
    }
    if (embeddable(index["chunk_set_id"]).length === 0) problems.push("the set has no embeddable child chunks");
    for (const chunk of missingOf(index)) problems.push(`child ${String(chunk["ordinal"])} has no embedding`);
    for (const chunk of embeddable(index["chunk_set_id"])) {
      const stored = embeddingOf(chunk["id"], index["embedding_space_id"]);
      if (stored && (stored["embedding"] as unknown[]).length !== 768) problems.push(`child ${String(chunk["ordinal"])} has the wrong dimensions`);
    }
    return problems;
  }

  const rejected = (code: string, message: string) => json({ code, message, details: null, hint: null }, 400);

  const rpc: Record<string, (body: Row) => Response> = {
    get_or_create_paper: (body) => json(getOrCreatePaper(String(body["p_arxiv_id"]))),
    get_or_create_paper_version: (body) => {
      const paperId = getOrCreatePaper(String(body["p_arxiv_id"]));
      const existing = tables.paper_versions.find((version) => version["paper_id"] === paperId && version["version"] === body["p_version"]);
      if (existing) return json([versionResult(existing, false)]);
      const version: Row = {
        id: randomUUID(), paper_id: paperId, version: body["p_version"], title: body["p_title"], authors: body["p_authors"],
        abstract: body["p_abstract"], categories: body["p_categories"] ?? [], license_url: body["p_license_url"],
        submitted_at: body["p_submitted_at"], metadata: body["p_metadata"], status: "pending", active_build_id: null,
        active_index_version_id: null, created_at: nowIso(),
      };
      tables.paper_versions.push(version);
      return json([versionResult(version, true)]);
    },
    add_library_item: (body) => json(addLibraryItem(body["p_user_id"], body["p_paper_version_id"])),
    authorize_paper_scope: (body) => {
      const ids = body["p_paper_version_ids"];
      const wanted = Array.isArray(ids) ? ids : [];
      return json(tables.library_items
        .filter((item) => item["user_id"] === body["p_user_id"] && wanted.includes(item["paper_version_id"]))
        .map((item) => ({ paper_version_id: item["paper_version_id"], active_index_version_id: versionById(item["paper_version_id"])?.["active_index_version_id"] ?? null })));
    },
    list_library: (body) => {
      const items = tables.library_items.filter((item) => item["user_id"] === body["p_user_id"])
        .sort((left, right) => String(right["added_at"]).localeCompare(String(left["added_at"])) || String(right["paper_version_id"]).localeCompare(String(left["paper_version_id"])));
      return json(items.slice(0, Number(body["p_limit"])).map((item) => {
        const version = versionById(item["paper_version_id"]);
        return {
          paper_version_id: item["paper_version_id"], added_at: item["added_at"], last_opened_at: item["last_opened_at"], workspace_id: item["workspace_id"],
          arxiv_id: paperById(item["paper_id"])?.["arxiv_id"], version: version?.["version"], title: version?.["title"], status: version?.["status"],
          has_pdf: hasPdf(item["paper_version_id"]), active_index_version_id: version?.["active_index_version_id"] ?? null,
        };
      }));
    },
    enqueue_ingestion_job: (body) => {
      let job = tables.ingestion_jobs.find((candidate) => candidate["pipeline_key"] === body["p_pipeline_key"] && ACTIVE.has(String(candidate["status"])));
      const created = !job;
      if (!job) {
        job = {
          id: randomUUID(), paper_id: body["p_paper_id"], paper_version_id: body["p_paper_version_id"] ?? null,
          requested_version: body["p_requested_version"] ?? null, pipeline_key: body["p_pipeline_key"], status: "queued",
          step: body["p_first_step"] ?? "resolve", attempts: 0, max_attempts: 5, lease_token: null, lease_expires_at: null,
          next_attempt_at: nowIso(), last_error_code: null, progress: {}, created_at: nowIso(), updated_at: nowIso(),
        };
        tables.ingestion_jobs.push(job);
      }
      attach(job["id"], body["p_user_id"]);
      return json([{ job_id: job["id"], status: job["status"], step: job["step"], created }]);
    },
    get_ingestion_job_for_user: (body) => {
      const job = jobById(body["p_job_id"]);
      const attached = tables.ingestion_job_requests.some((request) => request["job_id"] === body["p_job_id"] && request["user_id"] === body["p_user_id"]);
      return json(job && attached ? [{ ...job }] : []);
    },
    claim_ingestion_step: (body) => {
      const job = jobById(body["p_job_id"]);
      const now = Date.now();
      if (!job || !ACTIVE.has(String(job["status"])) || Date.parse(String(job["next_attempt_at"])) > now) return json([]);
      if (job["lease_expires_at"] !== null && Date.parse(String(job["lease_expires_at"])) >= now) return json([]);
      if (Number(job["attempts"]) >= Number(job["max_attempts"])) {
        Object.assign(job, { status: "dead", lease_token: null, lease_expires_at: null, last_error_code: "LEASE_EXPIRED" });
        return json([]);
      }
      const steps = body["p_steps"];
      if (!Array.isArray(steps) || !steps.includes(job["step"])) return json([]);
      Object.assign(job, {
        status: "running", lease_token: body["p_token"], attempts: Number(job["attempts"]) + 1,
        lease_expires_at: new Date(now + Number(body["p_lease_seconds"]) * 1000).toISOString(), updated_at: nowIso(),
      });
      return json([{ ...job }]);
    },
    complete_ingestion_step: (body) => {
      const job = jobById(body["p_job_id"]);
      if (!job || job["status"] !== "running" || job["lease_token"] !== body["p_token"]) return json([]);
      const next = body["p_next_step"];
      Object.assign(job, {
        status: next === null ? "succeeded" : "queued", step: next ?? job["step"], attempts: 0, lease_token: null, lease_expires_at: null,
        next_attempt_at: nowIso(), last_error_code: null, progress: { ...(job["progress"] as Row), ...(body["p_progress"] as Row) },
        paper_version_id: body["p_paper_version_id"] ?? job["paper_version_id"], updated_at: nowIso(),
      });
      return json([{ ...job }]);
    },
    fail_ingestion_step: (body) => {
      const job = jobById(body["p_job_id"]);
      if (!job || job["status"] !== "running" || job["lease_token"] !== body["p_token"]) return json([]);
      const outcome = body["p_outcome"];
      const attempts = Number(job["attempts"]);
      if (outcome === "defer") {
        if (typeof body["p_retry_at"] !== "string") return json({ message: "fail_ingestion_step: defer needs p_retry_at" }, 400);
        const at = Math.min(Math.max(Date.parse(body["p_retry_at"]), Date.now()), Date.now() + 86_400_000);
        Object.assign(job, {
          status: "queued", attempts: Math.max(attempts - 1, 0), next_attempt_at: new Date(at).toISOString(),
          lease_token: null, lease_expires_at: null, last_error_code: body["p_error_code"], updated_at: nowIso(),
        });
        return json([{ ...job }]);
      }
      const retry = outcome === "retry" && attempts < Number(job["max_attempts"]);
      const backoff = Date.now() + Math.min(2 ** attempts * 30_000, 3_600_000);
      const retryAt = typeof body["p_retry_at"] === "string" ? Math.min(Date.parse(body["p_retry_at"]), Date.now() + 86_400_000) : 0;
      Object.assign(job, {
        status: retry ? "queued" : outcome === "failed" ? "failed" : "dead",
        next_attempt_at: retry ? new Date(Math.max(backoff, retryAt)).toISOString() : job["next_attempt_at"],
        lease_token: null, lease_expires_at: null, last_error_code: body["p_error_code"], updated_at: nowIso(),
      });
      return json([{ ...job }]);
    },
    insert_document_build: (body) => {
      if (buildFault.remaining > 0) {
        buildFault.remaining -= 1;
        return json({ code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null }, 500);
      }
      const source = tables.source_files.find((file) => file["id"] === body["p_pdf_source_id"] && file["paper_version_id"] === body["p_paper_version_id"] && file["kind"] === "pdf");
      if (!source) return json({ code: "23503", message: "the PDF source is not this version's PDF", details: null, hint: null }, 409);
      const pages = body["p_pages"];
      const elements = body["p_elements"];
      if (!Array.isArray(pages) || pages.length === 0 || !Array.isArray(elements)) return json({ code: "22023", message: "bad build", details: null, hint: null }, 400);
      const sameKey = (build: Row) => build["paper_version_id"] === body["p_paper_version_id"] && build["builder_version"] === body["p_builder_version"] && build["pdf_source_id"] === body["p_pdf_source_id"];
      const existing = tables.document_builds.find(sameKey);
      if (existing && (existing["status"] === "ready" || existing["status"] === "retired")) return json([{ build_id: existing["id"], status: existing["status"], created: false }]);
      if (existing) {
        const id = existing["id"];
        tables.document_builds = tables.document_builds.filter((build) => build !== existing);
        for (const table of ["document_pages", "document_elements", "element_relations"] as const) tables[table] = tables[table].filter((row) => row["build_id"] !== id);
      }
      const id = randomUUID();
      tables.document_builds.push({
        id, paper_version_id: body["p_paper_version_id"], pdf_source_id: body["p_pdf_source_id"], html_source_id: null,
        builder_version: body["p_builder_version"], extractor_version: body["p_extractor_version"], status: "ready", quality: body["p_quality"], created_at: nowIso(),
      });
      for (const page of pages as Row[]) {
        const text = String(page["text"]);
        if (text.includes("\u0000")) return json({ code: "22P05", message: "unsupported Unicode escape sequence", details: null, hint: null }, 400);
        tables.document_pages.push({ build_id: id, page_number: page["page"], view_box: page["viewBox"], rotation: page["rotation"], text, line_boxes: page["lineBoxes"] });
      }
      for (const element of elements as Row[]) {
        const location = element["location"] as Row;
        tables.document_elements.push({
          build_id: id, id: element["id"], ordinal: element["ordinal"], kind: element["kind"], section_path: element["sectionPath"] ?? [],
          text: element["text"], latex: element["latex"] ?? null, label: element["label"] ?? null, html_ref: element["htmlRef"] ?? null,
          pdf_spans: element["pdfSpans"] ?? [], boxes: element["boxes"] ?? [], location_status: location["status"],
          location_confidence: location["confidence"], source: element["source"], attrs: element["attrs"] ?? {},
        });
      }
      for (const relation of (body["p_relations"] ?? []) as Row[]) tables.element_relations.push({ build_id: id, ...relation });
      return json([{ build_id: id, status: "ready", created: true }]);
    },
    insert_chunk_set: (body) => {
      if (chunkFault.remaining > 0) {
        chunkFault.remaining -= 1;
        return json({ code: chunkFault.code ?? "57014", message: "fake chunk set failure", details: null, hint: null }, 500);
      }
      const build = tables.document_builds.find((row) => row["id"] === body["p_build_id"] && row["status"] === "ready");
      if (!build) return json({ code: "23503", message: "the build is not a ready document build", details: null, hint: null }, 409);
      const chunks = body["p_chunks"];
      if (!Array.isArray(chunks) || chunks.length === 0) return json({ code: "22023", message: "bad chunk set", details: null, hint: null }, 400);
      const sameKey = (set: Row) => set["build_id"] === body["p_build_id"] && set["chunker_version"] === body["p_chunker_version"];
      const existing = tables.chunk_sets.find(sameKey);
      if (existing && (existing["status"] === "ready" || existing["status"] === "retired")) {
        return json([{ chunk_set_id: existing["id"], status: existing["status"], created: false, chunk_count: existing["chunk_count"] }]);
      }
      if (existing) removeChunkSet(existing["id"]);
      if ((chunks as Row[]).some((chunk) => !Array.isArray(chunk["pieces"]) || chunk["pieces"].length === 0)) {
        return json({ code: "23514", message: "chunk set provenance is incomplete: no provenance", details: null, hint: null }, 400);
      }
      const id = randomUUID();
      const ids = new Map<string, string>();
      for (const chunk of chunks as Row[]) ids.set(`${String(chunk["level"])}:${String(chunk["ordinal"])}`, randomUUID());
      const children = (chunks as Row[]).filter((chunk) => chunk["level"] === "child");
      tables.chunk_sets.push({ id, build_id: body["p_build_id"], chunker_version: body["p_chunker_version"], status: "ready", chunk_count: children.length, stats: body["p_stats"], created_at: nowIso() });
      for (const chunk of chunks as Row[]) {
        const chunkId = ids.get(`${String(chunk["level"])}:${String(chunk["ordinal"])}`);
        const parentId = typeof chunk["parentOrdinal"] === "number" ? ids.get(`parent:${chunk["parentOrdinal"]}`) ?? null : null;
        tables.chunks.push({
          id: chunkId, chunk_set_id: id, ordinal: chunk["ordinal"], level: chunk["level"], parent_chunk_id: parentId, kind: chunk["kind"],
          section_path: chunk["sectionPath"], context_header: chunk["contextHeader"], text: chunk["text"], token_estimate: chunk["tokenEstimate"],
        });
        for (const piece of chunk["pieces"] as Row[]) {
          tables.chunk_elements.push({
            chunk_id: chunkId, build_id: body["p_build_id"], element_id: piece["elementId"], char_start: piece["chunkStart"], char_end: piece["chunkEnd"],
            element_start: piece["elementStart"], element_end: piece["elementEnd"],
          });
        }
      }
      return json([{ chunk_set_id: id, status: "ready", created: true, chunk_count: children.length }]);
    },
    ensure_index_version: (body) => {
      const set = tables.chunk_sets.find((row) => row["id"] === body["p_chunk_set_id"] && row["status"] === "ready");
      if (!set) return rejected("23503", "the chunk set is not a ready chunk set");
      if (!tables.embedding_spaces.some((space) => space["id"] === body["p_embedding_space_id"] && space["status"] === "active")) {
        return rejected("23503", "the embedding space is not an active space");
      }
      let index = tables.index_versions.find((row) => row["chunk_set_id"] === set["id"] && row["embedding_space_id"] === body["p_embedding_space_id"]);
      const created = !index;
      if (!index) {
        const build = tables.document_builds.find((row) => row["id"] === set["build_id"]);
        index = {
          id: randomUUID(), chunk_set_id: set["id"], embedding_space_id: body["p_embedding_space_id"], build_id: set["build_id"],
          paper_version_id: build?.["paper_version_id"], status: "building", embedded_count: null, created_at: nowIso(), published_at: null, retired_at: null,
        };
        tables.index_versions.push(index);
      } else if (index["status"] === "failed") {
        index["status"] = "building";
      }
      const all = embeddable(set["id"]);
      return json([{ index_version_id: index["id"], status: index["status"], created, embeddable_count: all.length, embedded_count: all.length - missingOf(index).length }]);
    },
    list_missing_chunk_embeddings: (body) => {
      const index = indexById(body["p_index_version_id"]);
      if (!index) return json([]);
      const limit = Math.min(Math.max(Number(body["p_limit"]), 1), 100);
      return json(missingOf(index).sort((a, b) => Number(a["ordinal"]) - Number(b["ordinal"])).slice(0, limit)
        .map((chunk) => ({ chunk_id: chunk["id"], ordinal: chunk["ordinal"], context_header: chunk["context_header"], text: chunk["text"] })));
    },
    insert_chunk_embeddings: (body) => {
      if (embeddingFault.remaining > 0) {
        embeddingFault.remaining -= 1;
        return json({ code: embeddingFault.code ?? "57014", message: "fake embedding store failure", details: null, hint: null }, 500);
      }
      const items = body["p_embeddings"];
      if (!Array.isArray(items) || items.length === 0 || items.length > 100) return rejected("22023", "p_embeddings must be an array of 1 to 100 items");
      const index = indexById(body["p_index_version_id"]);
      if (!index) return rejected("23503", "no such index version");
      if (index["status"] !== "building") return rejected("23514", `the index version is ${String(index["status"])}, not building`);
      for (const item of items as Row[]) {
        const embedding = item["embedding"];
        if (!Array.isArray(embedding) || embedding.length !== 768 || embedding.some((x) => typeof x !== "number")) return rejected("22023", "each item needs an embedding of 768 numbers");
        if (!embeddable(index["chunk_set_id"]).some((chunk) => chunk["id"] === item["chunkId"])) return rejected("23503", "a chunk is not an embeddable chunk of the set");
      }
      let inserted = 0;
      for (const item of items as Row[]) {
        if (embeddingOf(item["chunkId"], index["embedding_space_id"])) continue;
        tables.chunk_embeddings.push({ chunk_id: item["chunkId"], embedding_space_id: index["embedding_space_id"], embedding: item["embedding"], created_at: nowIso() });
        inserted += 1;
      }
      return json([{ inserted, missing: missingOf(index).length }]);
    },
    validate_index_version: (body) => {
      const index = indexById(body["p_index_version_id"]);
      if (!index) return rejected("23503", "no such index version");
      const problems = indexProblems(index);
      if (index["status"] === "building") index["status"] = problems.length === 0 ? "validating" : "failed";
      const pages = tables.document_pages.filter((page) => page["build_id"] === index["build_id"]).length;
      return json([{ status: index["status"], problem_count: problems.length, problems: problems.slice(0, 20), page_count: pages, pages_covered: pages }]);
    },
    publish_index_version: (body) => {
      const index = indexById(body["p_index_version_id"]);
      if (!index) return rejected("23503", "no such index version");
      const version = versionById(index["paper_version_id"]);
      if (!version) return rejected("23503", "no such paper version");
      const active = version["active_index_version_id"] ?? null;
      const answer = (state: string, previous: unknown = null) =>
        json([{ state, paper_version_id: version["id"], active_index_version_id: version["active_index_version_id"] ?? null, previous_index_version_id: previous }]);
      if (active === index["id"]) return answer("already_active");
      if (index["status"] === "ready" || index["status"] === "retired") return answer("superseded");
      if (index["status"] !== "validating") return answer("not_validated");
      if (active !== (body["p_expected_active"] ?? null)) return answer("conflict");
      const problems = indexProblems(index);
      if (problems.length > 0) return rejected("23514", `the index version is incomplete: ${problems[0]}`);
      Object.assign(index, { status: "ready", published_at: nowIso(), embedded_count: embeddable(index["chunk_set_id"]).length });
      Object.assign(version, { active_index_version_id: index["id"], active_build_id: index["build_id"], status: "ready" });
      const previous = active === null ? undefined : indexById(active);
      if (previous && previous["status"] === "ready") Object.assign(previous, { status: "retired", retired_at: nowIso() });
      return answer("published", active);
    },
    reserve_embedding_usage: (body) => {
      const items = Number(body["p_items"]);
      if (!Number.isInteger(items) || items < 1 || items > Math.min(100, Number(body["p_minute_limit"]))) return rejected("22023", "Invalid embedding usage reservation");
      embedReservations.calls.push(items);
      return json(embedReservations.respond(items));
    },
    acquire_arxiv_request: (body) => { gateCalls.push(`acquire:${String(body["p_token"])}`); return json(true); },
    release_arxiv_request: (body) => { gateCalls.push(`release:${String(body["p_pause_ms"])}`); return json(null); },
  };

  function rest(method: string, table: keyof Tables, params: URLSearchParams, body: unknown, prefer: string): Response {
    const rows = tables[table];
    const select = params.get("select");
    if (method === "GET" || method === "HEAD") {
      let found = filterRows(rows, params);
      const order = params.get("order");
      if (order) {
        const [column, direction] = order.split(".");
        const byColumn = (left: Row, right: Row) => {
          const [a, b] = [left[column], right[column]];
          return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
        };
        found = [...found].sort((left, right) => byColumn(left, right) * (direction === "desc" ? -1 : 1));
      }
      const limit = params.get("limit");
      const limited = limit ? found.slice(0, Number(limit)) : found;
      const headers: Record<string, string> = prefer.includes("count=exact") ? { "content-range": `*/${found.length}` } : {};
      if (method === "HEAD") return new Response(null, { status: 200, headers });
      return json(limited.map((row) => project(row, select)), 200, headers);
    }
    if (method === "PATCH") {
      const update = body as Row;
      const found = filterRows(rows, params);
      if (table === "ingestion_jobs" && typeof update["pipeline_key"] === "string") {
        const clash = rows.some((row) => !found.includes(row) && row["pipeline_key"] === update["pipeline_key"] && ACTIVE.has(String(row["status"])));
        if (clash && found.some((row) => ACTIVE.has(String(row["status"])))) {
          return json({ code: "23505", message: "duplicate key value violates unique constraint \"ingestion_jobs_active_key\"", details: null, hint: null }, 409);
        }
      }
      for (const row of found) Object.assign(row, update);
      return prefer.includes("return=representation") ? json(found.map((row) => project(row, select))) : new Response(null, { status: 204 });
    }
    if (method === "POST") {
      const inserted = Array.isArray(body) ? body as Row[] : [body as Row];
      if (!prefer.includes("resolution=ignore-duplicates")) throw new Error(`fake: unsupported insert into ${table}`);
      if (table === "ingestion_job_requests") {
        for (const row of inserted) attach(row["job_id"], row["user_id"]);
        return new Response(null, { status: 201 });
      }
      if (table === "source_files" && params.get("on_conflict") === "paper_version_id,kind") {
        for (const row of inserted) insertSourceFile(row);
        return new Response(null, { status: 201 });
      }
      throw new Error(`fake: unsupported insert into ${table}`);
    }
    throw new Error(`fake: unsupported ${method} ${table}`);
  }

  const objects = new Map<string, StoredObject>();
  const storageCalls: StorageCall[] = [];
  /** Set to make the next storage requests fail with this HTTP status (a storage outage). */
  const storageFault: { status: number | null; remaining: number; code?: string } = { status: null, remaining: 0 };
  let signatures = 0;

  async function storage(request: Request, url: URL): Promise<Response> {
    const route = url.pathname.replace("/storage/v1/", "");
    const sign = route.startsWith("object/sign/");
    const info = route.startsWith("object/info/");
    const key = decodeURIComponent(route.replace(/^object\/(sign\/|info\/)?/, ""));
    const bucket = key.slice(0, key.indexOf("/"));
    const call: StorageCall = { method: request.method, path: route, upsert: request.headers.get("x-upsert") };
    storageCalls.push(call);
    if (storageFault.status !== null && storageFault.remaining > 0) {
      storageFault.remaining -= 1;
      return json({ statusCode: String(storageFault.status), code: storageFault.code, error: "Internal", message: "fake storage outage" }, storageFault.status);
    }
    if (!route.startsWith("object/") || !(bucket in BUCKET_LIMITS)) return json({ statusCode: "400", error: "invalid", message: `fake: unexpected storage ${request.method} ${route}` }, 400);
    if (request.method === "GET" && info) {
      const object = objects.get(key);
      // Like Supabase Storage: HTTP 400 with statusCode "404" and code NoSuchKey, which `exists()` reads as missing.
      if (!object) return json({ statusCode: "404", code: "NoSuchKey", error: "not_found", message: "Object not found" }, 400);
      return json({ id: randomUUID(), name: key.slice(bucket.length + 1), bucket_id: bucket, size: object.bytes.byteLength, content_type: object.contentType });
    }
    if (request.method === "GET" && !sign) {
      const object = objects.get(key);
      if (!object) return json({ statusCode: "404", error: "not_found", message: "Object not found" }, 400);
      return new Response(object.bytes.slice(), { headers: { "content-type": object.contentType } });
    }
    if (request.method === "POST" && sign) {
      const body: unknown = JSON.parse(await request.text());
      call.expiresIn = typeof body === "object" && body !== null && "expiresIn" in body ? body.expiresIn : undefined;
      if (!objects.has(key)) return json({ statusCode: "404", error: "not_found", message: "Object not found" }, 400);
      signatures += 1;
      return json({ signedURL: `/object/sign/${key}?token=fake-signature-${signatures}` });
    }
    if (request.method === "POST") {
      const bytes = new Uint8Array(await request.arrayBuffer());
      const contentType = request.headers.get("content-type") ?? "";
      const limits = BUCKET_LIMITS[bucket];
      if (!limits.types.includes(contentType)) return json({ statusCode: "415", error: "invalid_mime_type", message: "mime type not supported" }, 400);
      if (bytes.byteLength > limits.maxBytes) return json({ statusCode: "413", error: "Payload too large", message: "The object exceeded the maximum allowed size" }, 400);
      if (objects.has(key) && request.headers.get("x-upsert") !== "true") return json({ statusCode: "409", error: "Duplicate", message: "The resource already exists" }, 400);
      objects.set(key, { bytes, contentType });
      return json({ Id: randomUUID(), Key: key });
    }
    return json({ statusCode: "400", error: "invalid", message: `fake: unsupported storage ${request.method} ${route}` }, 400);
  }

  const client: SupabaseClient = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname.startsWith("/storage/v1/")) return storage(request, url);
        const text = request.body ? await request.text() : "";
        const body: unknown = text ? JSON.parse(text) : {};
        const path = url.pathname.replace("/rest/v1/", "");
        requests.push({ method: request.method, path, params: url.searchParams, body });
        if (path.startsWith("rpc/")) {
          const handler = rpc[path.slice(4)];
          if (!handler) return json({ message: `fake: unexpected rpc ${path}` }, 500);
          return handler(body as Row);
        }
        if (!(path in tables)) return json({ message: `fake: unexpected table ${path}` }, 500);
        return rest(request.method, path as keyof Tables, url.searchParams, body, request.headers.get("prefer") ?? "");
      },
    },
  });

  return { client, tables, requests, gateCalls, jobById, objects, storageCalls, storageFault, buildFault, chunkFault, embeddingFault, embedReservations };
}

// ---------------------------------------------------------------------------------------------------------------
// A fake arXiv (export API and version-exact abstract pages)
// ---------------------------------------------------------------------------------------------------------------

export type FakeArxivPaper = {
  latest: number;
  title?: string;
  /** License per version; a missing entry shows the default arXiv license. */
  licenses?: Record<number, string>;
  withdrawn?: number[];
  /** PDF bytes per version; a missing entry serves {@link fakePdfBytes}. */
  pdf?: Record<number, Uint8Array<ArrayBuffer>>;
  /** HTML per version; null answers 404 (no HTML); a missing entry serves {@link latexmlHtmlFor}. */
  html?: Record<number, string | null>;
};

export const DEFAULT_LICENSE = "http://arxiv.org/licenses/nonexclusive-distrib/1.0/";

export function atomFor(versionedId: string, title = "A test & paper"): string {
  const escaped = title.replace(/&/g, "&amp;");
  return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><entry><id>http://arxiv.org/abs/${versionedId}</id><updated>2024-02-01T00:00:00Z</updated><title>${escaped}</title><summary>We compared exposure and outcomes.</summary><published>2024-01-01T00:00:00Z</published><author><name>A. Scientist</name></author><author><name>B. Researcher</name></author><category term="cs.AI"/><link href="https://arxiv.org/abs/${versionedId}" rel="alternate"/><link href="https://arxiv.org/pdf/${versionedId}" rel="related" title="pdf"/></entry></feed>`;
}

/** Shaped like the real page's relevant parts (og:url, the full-text list and the license block), nothing more. */
export function absPageFor(versionedId: string, options: { licenseUrl?: string | null; withdrawn?: boolean } = {}): string {
  const access = options.withdrawn
    ? "<li>Withdrawn</li>"
    : `<li><a href="/pdf/${versionedId}" class="abs-button download-pdf">View PDF</a></li>`;
  const license = options.withdrawn
    ? "<div hidden>No license for this version due to withdrawn</div>"
    : options.licenseUrl === null ? "" : `<a href="${options.licenseUrl ?? DEFAULT_LICENSE}" title="Rights to this article">view license</a>`;
  return `<!DOCTYPE html><html><head><meta property="og:url" content="https://arxiv.org/abs/${versionedId}" /></head><body><div class="extra-services"><div class="full-text"><h2>Access Paper:</h2><ul>${access}</ul><div class="abs-license">${license}</div></div></div></body></html>`;
}

/** A tiny stand-in PDF: the `%PDF-` magic is all the source steps check. */
export function fakePdfBytes(versionedId: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`%PDF-1.7\n% fake PDF for ${versionedId}\n%%EOF\n`);
}

/** Shaped like arXiv's LaTeXML pages in the parts the HTML step checks (generator comment, ltx_document). */
export function latexmlHtmlFor(versionedId: string, body = "<p class=\"ltx_p\">Text.</p>"): string {
  return `<!DOCTYPE html><html lang="en"><head><title>${versionedId}</title><!--Generated by LaTeXML (version 0.8.8) http://dlmf.nist.gov/LaTeXML/.--></head><body><div class="ltx_page_main"><article class="ltx_document ltx_authors_1line">${body}</article></div></body></html>`;
}

export function fakeArxiv(papers: Record<string, FakeArxivPaper>, overrides: { status?: number; headers?: Record<string, string> } = {}) {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (init?.redirect !== "error") throw new Error("fake arXiv: requests must use redirect: error");
    if (overrides.status) return new Response("", { status: overrides.status, headers: overrides.headers });
    const parsed = new URL(url);
    const html = parsed.pathname.match(/^\/html\/(.+)v(\d+)$/);
    if (html) {
      if (parsed.hostname !== "arxiv.org") throw new Error(`fake arXiv: HTML is only on arxiv.org, not ${parsed.hostname}`);
      const paper = papers[html[1]];
      const version = Number(html[2]);
      if (!paper || version > paper.latest) return new Response("", { status: 404 });
      const page = paper.html && version in paper.html ? paper.html[version] : latexmlHtmlFor(`${html[1]}v${version}`);
      return page === null ? new Response("<html>No HTML</html>", { status: 404 }) : new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (parsed.hostname !== "export.arxiv.org") throw new Error(`fake arXiv: unexpected host ${parsed.hostname}`);
    const pdf = parsed.pathname.match(/^\/pdf\/(.+)v(\d+)$/);
    if (pdf) {
      const paper = papers[pdf[1]];
      const version = Number(pdf[2]);
      if (!paper || version > paper.latest) return new Response("", { status: 404 });
      const bytes = paper.pdf?.[version] ?? fakePdfBytes(`${pdf[1]}v${version}`);
      return new Response(bytes, { headers: { "content-type": "application/pdf" } });
    }
    if (parsed.pathname === "/api/query") {
      const requested = parsed.searchParams.get("id_list") ?? "";
      const match = requested.match(/^(.*?)(?:v(\d+))?$/);
      const paper = match ? papers[match[1]] : undefined;
      const version = match?.[2] ? Number(match[2]) : paper?.latest;
      if (!paper || !version || version > paper.latest) return new Response(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>`);
      return new Response(atomFor(`${match?.[1]}v${version}`, paper.title));
    }
    const abs = parsed.pathname.match(/^\/abs\/(.+)v(\d+)$/);
    if (abs) {
      const paper = papers[abs[1]];
      const version = Number(abs[2]);
      if (!paper || version > paper.latest) return new Response("", { status: 404 });
      return new Response(absPageFor(`${abs[1]}v${version}`, { licenseUrl: paper.licenses?.[version], withdrawn: paper.withdrawn?.includes(version) }));
    }
    return new Response("", { status: 404 });
  };
  return { fetch: fetcher, calls };
}
