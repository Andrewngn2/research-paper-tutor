/**
 * An in-memory stand-in for the Data API calls of the T0051 ask flow: the T0051 conversation and message functions
 * (mirroring the documented semantics of migration 20261118160000_research_conversations.sql: owner filters, the
 * per-request claim, the lease and its expiry view, the one-transaction completion and its scope checks), the T0042
 * scope function, the T0049 search functions (a simplified word-overlap search) and `load_citation_documents`, over one
 * fixture build (`canonical-document.valid.synthetic-filter.json`). The SQL itself is verified on a real PostgreSQL
 * (docs/verification/T0051.md). Not a test file (the runner loads tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CanonicalDocumentSchema, type CanonicalDocument } from "../src/lib/research/contracts.ts";

export type Row = Record<string, unknown>;
type Call = { fn: string; body: Row };

const FIXTURES = new URL("../fixtures/research/contracts/", import.meta.url);
export const DOCUMENT: CanonicalDocument = CanonicalDocumentSchema.parse(JSON.parse(await readFile(new URL("canonical-document.valid.synthetic-filter.json", FIXTURES), "utf8")));
export const PAPER = DOCUMENT.build.paperVersionId;
export const BUILD = DOCUMENT.build.id;
export const INDEX = "33333333-3333-4333-8333-333333333333";
/** Elements indexed as child chunks (one per element). */
export const CHUNK_ELEMENTS = ["el_000004", "el_000011", "el_000012"] as const;

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const STOP = new Set(["the", "a", "of", "what", "does", "is", "in", "and", "how", "which", "did", "was", "to", "it"]);

class RpcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class FakeResearchDb {
  /** Milliseconds; the fake's now() for leases. */
  clock = Date.parse("2026-11-18T12:00:00.000Z");
  library: Array<{ userId: string; paperVersionId: string }> = [];
  /** paper_versions.active_index_version_id */
  active = new Map<string, string | null>([[PAPER, INDEX]]);
  conversations: Row[] = [];
  conversationPapers: Row[] = [];
  messages: Row[] = [];
  citations: Row[] = [];
  calls: Call[] = [];
  /** Delays one RPC (to interleave concurrent calls). */
  gate: { fn: string; wait: Promise<void> } | null = null;

  private iso(ms = this.clock): string {
    return new Date(ms).toISOString();
  }

  addToLibrary(userId: string, paperVersionId = PAPER): void {
    this.library.push({ userId, paperVersionId });
  }

  removeFromLibrary(userId: string, paperVersionId = PAPER): void {
    this.library = this.library.filter((item) => !(item.userId === userId && item.paperVersionId === paperVersionId));
    // on delete cascade from library_items
    this.conversationPapers = this.conversationPapers.filter((row) => !(row.user_id === userId && row.paper_version_id === paperVersionId));
  }

  private conversationRow(conversation: Row): Row {
    const papers = this.conversationPapers.filter((row) => row.conversation_id === conversation.id)
      .sort((a, b) => Number(a.position) - Number(b.position)).map((row) => row.paper_version_id);
    return { id: conversation.id, title: conversation.title, created_at: conversation.created_at, updated_at: conversation.updated_at, paper_version_ids: papers };
  }

  private view(userId: unknown): Row[] {
    return this.messages.filter((m) => m.user_id === userId).map((m) => {
      const expired = m.status === "pending" && Date.parse(String(m.lease_expires_at)) <= this.clock;
      return {
        id: m.id, conversation_id: m.conversation_id, request_id: m.request_id, ordinal: m.ordinal, mode: m.mode, depth: m.depth,
        question: m.question, status: expired ? "failed" : m.status, lease_expires_at: expired ? null : m.lease_expires_at,
        outcome: m.outcome, warning: m.warning, answer: m.answer, error_code: expired ? "INTERRUPTED" : m.error_code,
        created_at: m.created_at, completed_at: expired ? m.lease_expires_at : m.completed_at,
      };
    });
  }

  private chunks() {
    return CHUNK_ELEMENTS.map((id, ordinal) => {
      const element = DOCUMENT.elements.find((e) => e.id === id);
      assert.ok(element);
      return {
        chunk_id: `00000000-0000-4000-8000-0000000000${(ordinal + 10).toString()}`, index_version_id: INDEX, level: "child", ordinal, kind: "text",
        parent_chunk_id: null, section_titles: ordinal === 0 ? ["1 Introduction"] : ["3 Results"], text: element.text,
        elements: [{
          elementId: element.id, chunkStart: 0, chunkEnd: element.text.length, elementStart: 0, elementEnd: element.text.length,
          ordinal: element.ordinal, kind: element.kind, label: null, latex: null, pdfSpans: element.pdfSpans,
        }],
      };
    });
  }

  private scope(ids: unknown): string[] {
    return (ids as string[]).filter((id) => id === INDEX && this.active.get(PAPER) === INDEX);
  }

  async rpc(fn: string, body: Row): Promise<unknown> {
    this.calls.push({ fn, body });
    if (this.gate && this.gate.fn === fn) {
      const { wait } = this.gate;
      this.gate = null;
      await wait;
    }
    switch (fn) {
      // T0042
      case "authorize_paper_scope": {
        const wanted = body.p_paper_version_ids as string[];
        return this.library.filter((item) => item.userId === body.p_user_id && wanted.includes(item.paperVersionId))
          .map((item) => ({ paper_version_id: item.paperVersionId, active_index_version_id: this.active.get(item.paperVersionId) ?? null }));
      }
      // T0049 (simplified)
      case "describe_search_scope":
        return this.scope(body.p_index_version_ids).map((id) => ({
          index_version_id: id, paper_version_id: PAPER, build_id: BUILD, chunk_set_id: "44444444-4444-4444-8444-444444444444",
          embedding_space_id: "gemini-embedding-2@768", child_count: CHUNK_ELEMENTS.length,
        }));
      case "search_chunks_dense":
        return this.scope(body.p_index_version_ids).length === 0 ? [] : this.chunks().map((chunk, i) => ({ chunk_id: chunk.chunk_id, index_version_id: INDEX, distance: 0.4 + i / 10 }));
      case "search_chunks_fts": {
        if (this.scope(body.p_index_version_ids).length === 0) return [];
        const terms = [...new Set(words(String(body.p_query)).filter((word) => !STOP.has(word)))];
        return this.chunks().map((chunk) => ({ chunk, matched: terms.filter((term) => words(chunk.text).includes(term)).length }))
          .filter((row) => row.matched > 0).sort((a, b) => b.matched - a.matched)
          .map(({ chunk, matched }) => ({ chunk_id: chunk.chunk_id, index_version_id: INDEX, score: 0.5, matched_terms: matched, query_terms: terms.length }));
      }
      case "search_elements_by_label":
        return [];
      case "load_search_chunks": {
        const wanted = new Set(body.p_chunk_ids as string[]);
        return this.scope(body.p_index_version_ids).length === 0 ? [] : this.chunks().filter((chunk) => wanted.has(chunk.chunk_id));
      }
      // T0051
      case "load_citation_documents": {
        const refs = body.p_refs as Array<{ buildId: string; elementIds: string[] }>;
        assert.ok(refs.length >= 1 && refs.length <= 5);
        if (!(body.p_index_version_ids as string[]).includes(INDEX)) return [];
        return refs.filter((ref) => ref.buildId === BUILD).map((ref) => {
          const elements = DOCUMENT.elements.filter((e) => ref.elementIds.includes(e.id));
          const pages = new Set(elements.flatMap((e) => e.pdfSpans.map((s) => s.page)));
          return {
            build_id: BUILD, paper_version_id: PAPER, builder_version: DOCUMENT.build.builderVersion, extractor_version: DOCUMENT.build.extractorVersion,
            pdf_sha256: DOCUMENT.build.pdfSha256, quality: DOCUMENT.build.quality, arxiv_id: DOCUMENT.metadata.arxivId, version: DOCUMENT.metadata.version,
            title: DOCUMENT.metadata.title, authors: DOCUMENT.metadata.authors, license_url: DOCUMENT.metadata.licenseUrl ?? null,
            pages: DOCUMENT.pages.filter((p) => pages.has(p.page)), elements,
          };
        });
      }
      case "create_conversation": {
        const ids = body.p_paper_version_ids as string[];
        if (ids.length < 1 || ids.length > 5 || new Set(ids).size !== ids.length) throw new RpcError("22023", "bad ids");
        if (ids.some((id) => !this.library.some((item) => item.userId === body.p_user_id && item.paperVersionId === id))) return [];
        const conversation = { id: randomUUID(), user_id: body.p_user_id, title: body.p_title, created_at: this.iso(), updated_at: this.iso() };
        this.conversations.push(conversation);
        ids.forEach((id, position) => this.conversationPapers.push({ conversation_id: conversation.id, user_id: body.p_user_id, paper_version_id: id, position }));
        return [this.conversationRow(conversation)];
      }
      case "list_conversations": {
        const rows = this.conversations.filter((c) => c.user_id === body.p_user_id)
          .filter((c) => body.p_paper_version_id === null || this.conversationPapers.some((p) => p.conversation_id === c.id && p.paper_version_id === body.p_paper_version_id))
          .filter((c) => body.p_before_updated_at === null || `${String(c.updated_at)}|${String(c.id)}` < `${String(body.p_before_updated_at)}|${String(body.p_before_id)}`)
          .sort((a, b) => `${String(b.updated_at)}|${String(b.id)}`.localeCompare(`${String(a.updated_at)}|${String(a.id)}`));
        return rows.slice(0, Math.min(Math.max(Number(body.p_limit), 1), 51)).map((c) => this.conversationRow(c));
      }
      case "get_conversation":
        return this.conversations.filter((c) => c.id === body.p_conversation_id && c.user_id === body.p_user_id).map((c) => this.conversationRow(c));
      case "list_conversation_messages":
        return this.view(body.p_user_id).filter((m) => m.conversation_id === body.p_conversation_id)
          .filter((m) => body.p_before_ordinal === null || Number(m.ordinal) < Number(body.p_before_ordinal))
          .sort((a, b) => Number(b.ordinal) - Number(a.ordinal)).slice(0, Math.min(Math.max(Number(body.p_limit), 1), 51));
      case "get_message":
        return this.view(body.p_user_id).filter((m) => m.id === body.p_message_id);
      case "get_message_by_request":
        return this.view(body.p_user_id).filter((m) => m.request_id === body.p_request_id);
      case "claim_message": {
        const conversation = this.conversations.find((c) => c.id === body.p_conversation_id && c.user_id === body.p_user_id);
        if (!conversation) return [];
        for (const m of this.messages) {
          if (m.user_id === body.p_user_id && m.request_id === body.p_request_id && m.status === "pending" && Date.parse(String(m.lease_expires_at)) <= this.clock) {
            Object.assign(m, { status: "failed", error_code: "INTERRUPTED", completed_at: m.lease_expires_at, lease_expires_at: null });
          }
        }
        let created = false;
        if (!this.messages.some((m) => m.user_id === body.p_user_id && m.request_id === body.p_request_id)) {
          const ordinal = Math.max(0, ...this.messages.filter((m) => m.conversation_id === conversation.id).map((m) => Number(m.ordinal))) + 1;
          this.messages.push({
            id: randomUUID(), conversation_id: conversation.id, user_id: body.p_user_id, request_id: body.p_request_id, ordinal, mode: body.p_mode,
            depth: body.p_depth, question: body.p_question, status: "pending", lease_expires_at: this.iso(this.clock + Number(body.p_lease_seconds) * 1000),
            outcome: null, warning: null, answer: null, error_code: null, index_version_ids: [], created_at: this.iso(), completed_at: null,
          });
          conversation.updated_at = this.iso();
          created = true;
        }
        return this.view(body.p_user_id).filter((m) => m.request_id === body.p_request_id).map((m) => ({ ...m, created }));
      }
      case "complete_message": {
        const m = this.messages.find((row) => row.id === body.p_message_id && row.user_id === body.p_user_id && row.status === "pending" && Date.parse(String(row.lease_expires_at)) > this.clock);
        if (!m) return false;
        const ivs = body.p_index_version_ids as string[];
        const papers = this.conversationPapers.filter((p) => p.conversation_id === m.conversation_id).map((p) => p.paper_version_id);
        if (ivs.length < 1 || ivs.some((iv) => iv !== INDEX || !papers.includes(PAPER))) throw new RpcError("22023", "index outside conversation");
        const citations = body.p_citations as Row[];
        if (citations.some((c) => c.status !== "rejected" && c.paperVersionId !== PAPER)) throw new RpcError("22023", "citation outside scope");
        const answer = body.p_answer as Row;
        assert.equal(answer.id, m.id);
        assert.equal(answer.outcome, body.p_outcome);
        Object.assign(m, {
          status: "complete", outcome: body.p_outcome, warning: body.p_warning, answer, index_version_ids: ivs, evidence_snapshot: body.p_evidence_snapshot,
          retrieval: body.p_retrieval, model: body.p_model, prompt_version: body.p_prompt_version, usage: body.p_usage, latency_ms: body.p_latency_ms,
          lease_expires_at: null, completed_at: this.iso(),
        });
        citations.forEach((c, ordinal) => this.citations.push({ message_id: m.id, ordinal, ...c }));
        return true;
      }
      case "finish_message": {
        if (!["failed", "cancelled"].includes(String(body.p_status))) throw new RpcError("22023", "bad status");
        const m = this.messages.find((row) => row.id === body.p_message_id && row.user_id === body.p_user_id && row.status === "pending");
        if (!m) return false;
        Object.assign(m, { status: body.p_status, error_code: body.p_error_code, latency_ms: body.p_latency_ms, lease_expires_at: null, completed_at: this.iso() });
        return true;
      }
      default:
        throw new Error(`unexpected rpc ${fn}`);
    }
  }

  get client(): SupabaseClient {
    return createClient("https://database.example", "server-test-key", {
      auth: { persistSession: false },
      global: { fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const path = new URL(request.url).pathname.replace("/rest/v1/", "");
        assert.ok(path.startsWith("rpc/"), `unexpected request ${path}`);
        const text = await request.text();
        try {
          const result = await this.rpc(path.slice(4), text ? (JSON.parse(text) as Row) : {});
          return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } });
        } catch (error: unknown) {
          if (!(error instanceof RpcError)) throw error;
          return new Response(JSON.stringify({ code: error.code, message: error.message, details: null, hint: null }), { status: 400, headers: { "content-type": "application/json" } });
        }
      } },
    });
  }

  callsOf(fn: string): Call[] {
    return this.calls.filter((call) => call.fn === fn);
  }
}
