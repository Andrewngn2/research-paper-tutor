/**
 * The generation sample (plan §12.3 generation metrics, §12.5 `generation.mts`): for each sampled item, the shipped
 * ask pipeline without persistence — `hybridSearch()` → `assembleEvidencePack()` → `loadCitationDocuments()` →
 * `answerWithEvidence()` (prompt, schema, citation pipeline and the one repair call of T0050) — with a generator
 * that is either live Gemini (the shared `requestResearchAnswerText()`) or a deterministic fake.
 *
 * Every generated text is cached by (model, request body), so a re-run, or a run resumed after a budget stop,
 * repeats no call and reproduces the same answers for the audit.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { GeminiProviderError } from "../../../src/lib/gemini-errors.ts";
import { answerWithEvidence, type GenerateResearchText, type GroundedAnswer, type ResearchAnswerRequestBody } from "../../../src/lib/research/answer.ts";
import { loadCitationDocuments } from "../../../src/lib/research/ask.ts";
import type { AnswerMessage, BenchmarkItem, ResearchAnswer } from "../../../src/lib/research/contracts.ts";
import { requestResearchAnswerText } from "../../../src/lib/research/gemini-research-request.ts";
import type { SearchDependencies } from "../../../src/lib/retrieval/search.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isAnswerable, paperKey } from "./benchmark.ts";
import type { AuditItem } from "./audit.ts";
import { JsonlCache } from "./cache.ts";
import { sha256Hex } from "./common.ts";
import { elementRangeOnPages, intentOf, runItem, type CorpusLookup } from "./evaluate.ts";
import type { PageRange } from "./metrics.ts";
import { Pacer, RateLimitStopError } from "./pacer.ts";

/** The app's default generation model (`DEFAULT_GEMINI_MODEL` in the server-only src/lib/gemini.ts; a test keeps them equal). */
export const EVAL_DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";
export const FAKE_GENERATOR_MODEL = "fake-generator-v1";

export type Generator = { kind: "gemini" | "fake"; model: string; generate: (body: ResearchAnswerRequestBody) => Promise<string | null> };

export function geminiGenerator(apiKey: string, model: string): Generator {
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new RangeError("Unexpected model name.");
  return { kind: "gemini", model, generate: (body) => requestResearchAnswerText({ apiKey, model, body, send: (url, init) => fetch(url, init) }) };
}

/** Evidence IDs and texts as the prompt shows them (`<evidence id="E1" …>\ntext\n</evidence>`). */
function promptEvidence(body: ResearchAnswerRequestBody): Array<{ id: string; text: string }> {
  const text = body.contents[0].parts[0].text;
  return [...text.matchAll(/<evidence id="(E\d+)"[^>]*>\n([\s\S]*?)(?:\n<latex>[\s\S]*?<\/latex>)?\n<\/evidence>/g)].map((match) => ({ id: match[1], text: match[2] }));
}

/**
 * A deterministic stand-in for the model, for harness validation only. It cites the (at most two) evidence items
 * sharing the most words of four or more letters with the question, each with a paper_claim quoting the item's
 * sentence that shares the most of them. For one question in three it adds a claim whose quote is not in the evidence (a rejected citation
 * and a downgrade), and for one in seven every quote is wrong until the repair request (the repair path).
 */
export function fakeGenerator(): Generator {
  return {
    kind: "fake",
    model: FAKE_GENERATOR_MODEL,
    generate: async (body) => {
      const prompt = body.contents[0].parts[0].text;
      const evidence = promptEvidence(body);
      const question = /<question>\n([\s\S]*?)\n<\/question>/.exec(prompt)?.[1] ?? "";
      const insufficient = JSON.stringify({ outcome: "insufficient_evidence", blocks: [{ type: "uncertainty", text: "The supplied passages do not address the question." }] });
      if (evidence.length === 0) return insufficient;
      const words = new Set(question.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []);
      const overlap = (text: string) => new Set((text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((word) => words.has(word))).size;
      const chosen = evidence.map((item, index) => ({ item, index, score: overlap(item.text) })).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 2);
      // The item's sentence sharing the most question words, as an exact copy of the item text (≤ 300 characters).
      const quote = (text: string) => {
        const sentences = text.split(/(?<=[.!?])\s+/).map((sentence) => sentence.slice(0, 300).trim()).filter((sentence) => sentence.length >= 12 && !/[‹›]/.test(sentence));
        return sentences.map((sentence, index) => ({ sentence, index, score: overlap(sentence) })).sort((a, b) => b.score - a.score || a.index - b.index)[0]?.sentence ?? "";
      };
      const seed = sha256Hex(question).charCodeAt(0);
      const repairing = prompt.includes("failed the citation checks");
      const wrong = "this sentence is not in any evidence item";
      const allWrong = seed % 7 === 0 && !repairing;
      const blocks: ResearchAnswer["blocks"] = chosen.filter(({ item }) => quote(item.text).length >= 12)
        .map(({ item }, index) => ({ type: "paper_claim", text: `Fake claim ${index + 1} from the evidence.`, citations: [{ evidenceId: item.id, quote: allWrong ? wrong : quote(item.text) }] }));
      if (seed % 3 === 0 && !repairing && !allWrong) {
        blocks.push({ type: "paper_claim", text: "Fake claim with a quote that is not in the evidence.", citations: [{ evidenceId: "E1", quote: wrong }] });
      }
      return blocks.length > 0 ? JSON.stringify({ outcome: "answered", blocks }) : insufficient;
    },
  };
}

export const GenerationCacheValueSchema = z.object({ text: z.string().nullable() });

/**
 * The generator behind the cache and the pacer. A 429 stops the run ({@link RateLimitStopError}). The fake generator
 * is never cached (it costs nothing, and a changed fake must not replay old answers).
 */
export function cachedGenerate(generator: Generator, cache: JsonlCache<z.infer<typeof GenerationCacheValueSchema>>, pacer: Pacer, counter: { calls: number; cached: number }): GenerateResearchText {
  return async (body) => {
    const key = sha256Hex(JSON.stringify([generator.model, body]));
    const cached = generator.kind === "fake" ? undefined : cache.get(key);
    if (cached) {
      counter.cached += 1;
      return cached.text;
    }
    await pacer.acquire(1);
    let text: string | null;
    try {
      text = await generator.generate(body);
    } catch (error) {
      if (error instanceof GeminiProviderError && error.status === 429) throw new RateLimitStopError("generation", 60_000);
      throw error;
    }
    counter.calls += 1;
    if (generator.kind !== "fake") cache.set(key, { text });
    return text;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// One item
// ---------------------------------------------------------------------------------------------------------------

export type GenerationRecord = {
  id: string;
  category: string;
  question: string;
  shortAnswer: string;
  expectAbstention: boolean;
  verified: boolean;
  packItems: number;
  weakRetrieval: boolean;
  outcome: AnswerMessage["outcome"];
  /** Model calls the answer used (0 when the pack was empty), whether or not they came from the cache. */
  calls: number;
  repair: GroundedAnswer["repair"];
  warning: string | null;
  citations: { generated: number; shown: number; verified: number; elementOnly: number; unlocated: number; rejected: number };
  downgradedClaims: number;
  supportUnverifiedBlocks: number;
  generationMs: number;
  message: AnswerMessage;
  goldOverlap: Array<Array<boolean | null>>;
};

const INSUFFICIENT_TEXT = "No passage of the paper matched this question, so it can't be answered from the paper.";

function citationRanges(citation: AnswerMessage["blocks"][number], lookup: CorpusLookup): Array<PageRange[]> {
  if (citation.type !== "paper_claim" && citation.type !== "interpretation") return [];
  return citation.citations.map((result) => {
    const paper = result.paperVersionId ? lookup.paperOfVersion.get(result.paperVersionId) : undefined;
    if (!paper) return [];
    if (result.anchor) return result.anchor.segments.map((segment) => ({ paper, page: segment.page, start: segment.start, end: segment.end }));
    const build = result.buildId ? lookup.builds.get(result.buildId) : undefined;
    return result.elementIds.flatMap((id) => {
      const element = build?.elements.get(id);
      return element ? elementRangeOnPages(paper, element.pdfSpans, 0, element.text.length) : [];
    });
  });
}

function overlapsGold(ranges: readonly PageRange[], gold: readonly PageRange[]): boolean {
  return ranges.some((range) => gold.some((span) => span.paper === range.paper && span.page === range.page && range.start < span.end && span.start < range.end));
}

export async function generateForItem(
  item: BenchmarkItem, deps: SearchDependencies, client: SupabaseClient, lookup: CorpusLookup, generate: GenerateResearchText,
): Promise<GenerationRecord> {
  const { result, pack } = await runItem(item, deps, lookup, intentOf("E3"));
  const started = performance.now();
  let grounded: GroundedAnswer | null = null;
  let message: AnswerMessage;
  if (!pack) {
    message = { id: randomUUID(), outcome: "insufficient_evidence", blocks: [{ type: "uncertainty", text: INSUFFICIENT_TEXT }] };
  } else {
    const documents = await loadCitationDocuments(client, result.indexVersionIds, pack);
    grounded = await answerWithEvidence({
      question: item.question, pack, depth: "standard", weakRetrieval: result.weakRetrieval,
      authorizedPaperVersionIds: result.paperVersionIds, documents, messageId: randomUUID(),
    }, generate);
    message = grounded.message;
  }
  const gold = item.gold.spans.map((span) => ({ paper: paperKey(span.paper), page: span.page, start: span.start, end: span.end }));
  const all = message.blocks.flatMap((block) => (block.type === "paper_claim" || block.type === "interpretation" ? block.citations : []));
  const count = (status: string) => all.filter((citation) => citation.status === status).length;
  return {
    id: item.id, category: item.category, question: item.question, shortAnswer: item.gold.shortAnswer ?? "(expected abstention)",
    expectAbstention: item.gold.expectAbstention, verified: item.verified, packItems: pack?.items.length ?? 0, weakRetrieval: result.weakRetrieval,
    outcome: message.outcome, calls: grounded?.calls ?? 0, repair: grounded?.repair ?? "none", warning: grounded?.warning ?? null,
    citations: { generated: all.length, shown: all.length - count("rejected"), verified: count("verified"), elementOnly: count("element_only"), unlocated: count("unlocated"), rejected: count("rejected") },
    downgradedClaims: grounded?.verification.downgradedClaims ?? 0,
    supportUnverifiedBlocks: message.blocks.filter((block) => (block.type === "paper_claim" || block.type === "interpretation") && block.supportUnverified === true).length,
    generationMs: Math.round(performance.now() - started),
    message,
    goldOverlap: message.blocks.map((block) => citationRanges(block, lookup).map((ranges) => (isAnswerable(item) ? overlapsGold(ranges, gold) : null))),
  };
}

export const toAuditItem = (record: GenerationRecord): AuditItem => ({
  id: record.id, category: record.category, question: record.question, shortAnswer: record.shortAnswer, message: record.message, goldOverlap: record.goldOverlap,
});

// ---------------------------------------------------------------------------------------------------------------
// Automatic generation metrics (§12.3; the owner audit adds correctness and support)
// ---------------------------------------------------------------------------------------------------------------

export type GenerationSummary = {
  items: number;
  modelCalls: number;
  repairs: number;
  outcomes: Record<string, number>;
  abstention: {
    unanswerable: number; abstained: number; recall: number | null; answerable: number; falseAbstentions: number; falseAbstentionRate: number | null; precision: number | null;
    /** Unanswerable items answered `partial` with a `notAddressed` note: they say what the paper does not cover (F103). */
    flaggedPartial: number;
    /** (abstained + flaggedPartial) / unanswerable. `recall` stays the strict reading. */
    recallIncludingFlagged: number | null;
  };
  citations: { generated: number; shown: number; verified: number; elementOnly: number; unlocated: number; rejected: number; rejectedBeforeDisplayRate: number | null };
  shownCitationsOverlappingGold: number | null;
  downgradedClaims: number;
  supportUnverifiedBlocks: number;
  generationMs: { p50: number | null; p95: number | null };
};

export function summarizeGeneration(records: readonly GenerationRecord[]): GenerationSummary {
  const abstained = (record: GenerationRecord) => record.outcome === "insufficient_evidence";
  const unanswerable = records.filter((record) => record.expectAbstention);
  const answerable = records.filter((record) => !record.expectAbstention);
  const correctAbstentions = unanswerable.filter(abstained).length;
  const falseAbstentions = answerable.filter(abstained).length;
  const flaggedPartial = unanswerable.filter((record) => record.outcome === "partial" && record.message.notAddressed !== undefined).length;
  const sum = (pick: (record: GenerationRecord) => number) => records.reduce((total, record) => total + pick(record), 0);
  const generated = sum((record) => record.citations.generated);
  const overlaps = records.flatMap((record) => record.message.blocks.flatMap((block, blockIndex) => (block.type === "paper_claim" || block.type === "interpretation"
    ? block.citations.flatMap((citation, index) => (citation.status === "rejected" ? [] : [record.goldOverlap[blockIndex]?.[index] ?? null]))
    : [])));
  const judgedOverlaps = overlaps.filter((value): value is boolean => value !== null);
  const times = records.filter((record) => record.calls > 0).map((record) => record.generationMs).sort((a, b) => a - b);
  const pct = (p: number) => (times.length === 0 ? null : times[Math.min(times.length - 1, Math.ceil(p * times.length) - 1)]);
  return {
    items: records.length,
    modelCalls: sum((record) => record.calls),
    repairs: records.filter((record) => record.repair !== "none").length,
    outcomes: records.reduce<Record<string, number>>((counts, record) => ({ ...counts, [record.outcome]: (counts[record.outcome] ?? 0) + 1 }), {}),
    abstention: {
      unanswerable: unanswerable.length, abstained: correctAbstentions, recall: unanswerable.length === 0 ? null : correctAbstentions / unanswerable.length,
      answerable: answerable.length, falseAbstentions, falseAbstentionRate: answerable.length === 0 ? null : falseAbstentions / answerable.length,
      precision: correctAbstentions + falseAbstentions === 0 ? null : correctAbstentions / (correctAbstentions + falseAbstentions),
      flaggedPartial, recallIncludingFlagged: unanswerable.length === 0 ? null : (correctAbstentions + flaggedPartial) / unanswerable.length,
    },
    citations: {
      generated, shown: sum((record) => record.citations.shown), verified: sum((record) => record.citations.verified),
      elementOnly: sum((record) => record.citations.elementOnly), unlocated: sum((record) => record.citations.unlocated),
      rejected: sum((record) => record.citations.rejected), rejectedBeforeDisplayRate: generated === 0 ? null : sum((record) => record.citations.rejected) / generated,
    },
    shownCitationsOverlappingGold: judgedOverlaps.length === 0 ? null : judgedOverlaps.filter(Boolean).length / judgedOverlaps.length,
    downgradedClaims: sum((record) => record.downgradedClaims),
    supportUnverifiedBlocks: sum((record) => record.supportUnverifiedBlocks),
    generationMs: { p50: pct(0.5), p95: pct(0.95) },
  };
}

/** A readable audit companion to the CSV: one section per item with its answer and citations. */
export function renderAuditMarkdown(records: readonly GenerationRecord[], meta: { split: string; generator: string; model: string; embedder: string }): string {
  const lines = [
    `# T0054 generation audit — ${meta.split} split, generator ${meta.generator} (${meta.model}), embeddings ${meta.embedder}`,
    "",
    "Fill `owner_correctness` (0, 1, 2) on each `answer` row and `owner_support` (supported, partial, unsupported) on each `citation` row of `audit.csv`, then run `node scripts/eval/generation.mts score`. A citation is **supported** when its quote, in context, supports its block's text; **partial** counts as not supported.",
    "",
  ];
  for (const record of records) {
    lines.push(`## ${record.id} (${record.category}${record.verified ? "" : ", item unverified"})`, "", `**Q:** ${record.question}`, "", `**Gold:** ${record.shortAnswer}`, "",
      `**Outcome:** ${record.outcome} · calls ${record.calls} · repair ${record.repair}${record.warning ? ` · ${record.warning}` : ""} · pack ${record.packItems} items${record.weakRetrieval ? " · weak retrieval" : ""}`, "");
    record.message.blocks.forEach((block, blockIndex) => {
      const flags = "downgraded" in block && block.downgraded ? " (downgraded)" : "";
      lines.push(`${blockIndex + 1}. *${block.type}${flags}:* ${block.text.replace(/\n+/g, " ")}`);
      if (block.type === "paper_claim" || block.type === "interpretation") {
        block.citations.forEach((citation, index) => {
          const overlap = record.goldOverlap[blockIndex]?.[index];
          lines.push(`   - [${citation.evidenceId}, ${citation.status}${citation.reason ? `: ${citation.reason}` : ""}${citation.page ? `, p${citation.page}` : ""}${overlap === null || overlap === undefined ? "" : overlap ? ", overlaps gold" : ", outside gold"}] "${citation.quote.replace(/\s+/g, " ")}"`);
        });
      }
    });
    if (record.message.notAddressed) lines.push("", `*Not addressed:* ${record.message.notAddressed}`);
    lines.push("");
  }
  return lines.join("\n");
}
