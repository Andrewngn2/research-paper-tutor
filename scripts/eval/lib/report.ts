/** Markdown renderings of harness results (the JSON files remain the source of truth). */
import type { AdoptionDecision, ExperimentSummary, GateDecision } from "./metrics.ts";

const fmt = (value: number | null, digits = 3) => (value === null ? "—" : value.toFixed(digits));

export type RetrievalReport = {
  meta: {
    ticket: "T0054";
    generatedAt: string;
    split: "dev" | "test";
    embedder: "gemini" | "fake";
    embeddingModel: string;
    buildSources: Record<string, string>;
    retrievalConfigVersion: string;
    retrievalConfigHash: string;
    chunkerVersion: string;
    items: { total: number; evaluated: number; answerable: number; unanswerable: number; skippedModes: Record<string, number> };
    verification: { verified: number; unverified: number };
    embedding: { requested: number; cached: number; embedded: number; calls: number };
    rpcCalls: Record<string, number>;
    elapsedMs: number;
    note: string;
  };
  experiments: Record<string, { label: string; summary: ExperimentSummary; items: unknown[] }>;
  adoption: AdoptionDecision;
};

export function renderRetrievalMarkdown(report: RetrievalReport): string {
  const { meta } = report;
  const ids = Object.keys(report.experiments);
  const row = (name: string, pick: (summary: ExperimentSummary) => string) => `| ${name} | ${ids.map((id) => pick(report.experiments[id].summary)).join(" | ")} |`;
  const categories = [...new Set(ids.flatMap((id) => Object.keys(report.experiments[id].summary.byCategory)))].sort();
  const lines = [
    `# T0054 retrieval — ${meta.split} split, ${meta.embedder === "fake" ? "FAKE embeddings (harness validation, not quality)" : `Gemini ${meta.embeddingModel}`}`,
    "",
    `Generated ${meta.generatedAt}. ${meta.note}`,
    "",
    `- Items: ${meta.items.total} in the split, ${meta.items.evaluated} \`ask\` items evaluated (${meta.items.answerable} answerable, ${meta.items.unanswerable} unanswerable); skipped selection modes: ${JSON.stringify(meta.items.skippedModes)}.`,
    `- Owner verification: ${meta.verification.verified} verified, ${meta.verification.unverified} unverified.`,
    `- Builds: ${Object.entries(meta.buildSources).map(([paper, source]) => `${paper} ${source}`).join(", ")}. Chunker ${meta.chunkerVersion}; retrieval ${meta.retrievalConfigVersion} \`${meta.retrievalConfigHash}\`.`,
    `- Embeddings: ${meta.embedding.requested} needed, ${meta.embedding.cached} from cache, ${meta.embedding.embedded} embedded in ${meta.embedding.calls} calls.`,
    "",
    `| Metric (answerable unless noted) | ${ids.map((id) => `${id} ${report.experiments[id].label}`).join(" | ")} |`,
    `|---|${ids.map(() => "---").join("|")}|`,
    row("Recall@5", (s) => fmt(s.recallAt5)),
    row("Recall@10", (s) => fmt(s.recallAt10)),
    row("All gold @10", (s) => fmt(s.allGoldAt10)),
    row("MRR", (s) => fmt(s.mrr)),
    row("nDCG@10", (s) => fmt(s.ndcgAt10)),
    row("**Gold-in-pack**", (s) => `**${fmt(s.goldInPack)}**`),
    row("Structural accuracy (n)", (s) => `${fmt(s.structural.accuracy)} (${s.structural.n})`),
    row("Result-vs-description pass (n; ties)", (s) => `${fmt(s.resultVsDescription.rate)} (${s.resultVsDescription.n}; ${s.resultVsDescription.tie})`),
    row("Weak-retrieval flag: answerable / unanswerable", (s) => `${fmt(s.weakRetrieval.answerableRate, 2)} / ${fmt(s.weakRetrieval.unanswerableRate, 2)}`),
    row("Best dense cosine p50: answerable / unanswerable", (s) => `${fmt(s.bestDenseSimilarity.answerable.p50)} / ${fmt(s.bestDenseSimilarity.unanswerable.p50)}`),
    row("Mean pack items / tokens (all items)", (s) => `${s.meanPackItems.toFixed(1)} / ${Math.round(s.meanPackTokens)}`),
    "",
    "Gold-in-pack by category (small n: read with care):",
    "",
    `| Category (n) | ${ids.join(" | ")} |`,
    `|---|${ids.map(() => "---").join("|")}|`,
    ...categories.map((category) => `| ${category} (${report.experiments[ids[ids.length - 1]].summary.byCategory[category]?.n ?? 0}) | ${ids.map((id) => fmt(report.experiments[id].summary.byCategory[category]?.goldInPack ?? null)).join(" | ")} |`),
    "",
    `E3 adoption rule (§12.6: ≥ 3 pp gold-in-pack over the best single retriever, no category regressing > 2 pp): best single ${report.adoption.bestSingle}, gain ${report.adoption.gainPp} pp, regressions ${report.adoption.regressions.length === 0 ? "none" : report.adoption.regressions.map((r) => `${r.category} ${r.deltaPp} pp (n=${r.n})`).join(", ")} → **${report.adoption.adopt ? "adopt" : "not adopted"}**.`,
    "",
  ];
  return lines.join("\n");
}

export function renderGate(decision: GateDecision): string {
  return [
    `Phase 1 exit gate: ${decision.decision}${decision.interim ? " (INTERIM: dev split)" : ""}`,
    ...decision.checks.map((check) => `  [${check.status === "pass" ? "PASS" : check.status === "fail" ? "FAIL" : "MISSING"}] ${check.name}: ${check.detail}`),
  ].join("\n");
}
