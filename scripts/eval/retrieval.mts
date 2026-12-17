/**
 * T0054 retrieval evaluation (plan §12.3, §12.5, §12.6 E1–E3). **No generation calls.**
 *
 *   node scripts/eval/retrieval.mts --dry-run --full                  # what a live dev + test run + generation sample would cost
 *   node scripts/eval/retrieval.mts --fake-embeddings                 # harness validation (dev; deterministic fake vectors)
 *   node --env-file=.env.local scripts/eval/retrieval.mts --live      # Gemini embeddings, dev split
 *   node --env-file=.env.local scripts/eval/retrieval.mts --live --split test --i-have-verified
 *
 * Needs the throwaway eval database (`node scripts/eval/local-db.mts up`). Each run embeds what the cache lacks
 * (paced, ≤ --max-embed-items), indexes the split's papers through the shipped stores, runs `hybridSearch()` and
 * `assembleEvidencePack()` for every `ask` item under E1 (dense only), E2 (full-text only) and E3 (the shipped
 * hybrid), and writes `<out>/retrieval-<split>-<embedder>.json` and `.md` (default out: .eval-cache/results/).
 */
import { CHUNKER_VERSION } from "../../src/lib/retrieval/chunker.ts";
import { RETRIEVAL_CONFIG, retrievalConfigHash } from "../../src/lib/retrieval/config.ts";
import { isAnswerable, loadBenchmarkItems, phaseOneItems, resolveSplit, stratifiedSample, verificationStatus } from "./lib/benchmark.ts";
import { UsageError, intOption, parseArgs, runMain, writeFileAtomic, writeJson } from "./lib/common.ts";
import { EXPERIMENTS, EXPERIMENT_IDS, evalSearchDependencies, intentOf, runItem, type ExperimentId } from "./lib/evaluate.ts";
import { e3AdoptionRule, summarize, type ItemOutcome } from "./lib/metrics.ts";
import { BudgetExhaustedError, RateLimitStopError, estimatePace } from "./lib/pacer.ts";
import { renderRetrievalMarkdown, type RetrievalReport } from "./lib/report.ts";
import {
  ASSUMED_DAILY_EMBED_LIMIT, DEFAULT_EMBED_ITEMS_PER_MINUTE, DEFAULT_GENERATE_PER_MINUTE, DEFAULT_GENERATION_SAMPLE, EXPECTED_REPAIR_RATE, RUN_OPTIONS, buildSourceOption, corpusEntries, estimateEmbeddings, outDir, prepareRun, runMode,
} from "./lib/run.ts";

const log = (line: string) => console.error(line);

function dryRun(full: boolean, args: ReturnType<typeof parseArgs>): number {
  const perMinute = intOption(args, "embed-per-minute", DEFAULT_EMBED_ITEMS_PER_MINUTE, 1);
  const splits = full ? (["dev", "test"] as const) : [resolveSplit(args.values.get("split"), args.flags.has("i-have-verified"))];
  const rows = splits.map((split) => {
    // Counting only: the test file is read for its item count and query texts, never searched, in a dry run.
    const { evaluated, skippedModes } = phaseOneItems(loadBenchmarkItems(split));
    const entries = corpusEntries(evaluated, buildSourceOption(args));
    return { split, items: evaluated.length, skippedModes, papers: entries.map((entry) => `${entry.paper.key} (${entry.build.source})`), ...estimateEmbeddings(entries, evaluated, perMinute) };
  });
  const totalUnits = rows.reduce((sum, row) => sum + row.documents.missing + row.queries.missing, 0);
  const generation = splits.map((split) => {
    const sample = stratifiedSample(phaseOneItems(loadBenchmarkItems(split)).evaluated, DEFAULT_GENERATION_SAMPLE);
    const expectedCalls = Math.round(sample.length * (1 + EXPECTED_REPAIR_RATE));
    return {
      split, sample: sample.length, expectedCalls, worstCaseCalls: sample.length * 2,
      minutesAtPace: estimatePace(expectedCalls, DEFAULT_GENERATE_PER_MINUTE, 1).minutes, perMinute: DEFAULT_GENERATE_PER_MINUTE,
    };
  });
  const generationNote = "Items whose pack is empty make no call; each answer makes 1 call, or 2 with a repair (§8.5). The sample's query embeddings are a subset of the retrieval run's, so they are already cached.";
  console.log(JSON.stringify({
    mode: "dry-run (no provider call, no database)", embeddingPacePerMinute: perMinute, splits: rows,
    total: { embeddingItems: totalUnits, embeddingCalls: estimatePace(totalUnits, perMinute, 100).calls, minutesAtPace: estimatePace(totalUnits, perMinute, 100).minutes, shareOfAssumedDailyLimit: Number((totalUnits / ASSUMED_DAILY_EMBED_LIMIT).toFixed(3)), assumedDailyLimit: ASSUMED_DAILY_EMBED_LIMIT },
    generation, generationNote,
  }, null, 1));
  return 0;
}

await runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { ...RUN_OPTIONS, full: "flag", experiments: "value" });
  if (args.flags.has("help")) {
    console.log("usage: retrieval.mts (--dry-run [--full] | --fake-embeddings | --live) [--split dev|test --i-have-verified] [--build-source auto|pdf|fixture] [--embed-per-minute 50] [--max-embed-items 500] [--experiments E1,E2,E3] [--out dir]");
    return 0;
  }
  const mode = runMode(args);
  if (mode === "dry-run") return dryRun(args.flags.has("full"), args);
  if (args.flags.has("full")) throw new UsageError("--full is for --dry-run only.");
  const split = resolveSplit(args.values.get("split"), args.flags.has("i-have-verified"));
  const experiments = (args.values.get("experiments")?.split(",") ?? [...EXPERIMENT_IDS]).map((id) => id.trim());
  const unknown = experiments.filter((id) => !EXPERIMENT_IDS.includes(id as ExperimentId));
  if (unknown.length > 0 || experiments.length === 0) throw new UsageError(`--experiments takes E1, E2, E3 (got ${unknown.join(", ")}).`);
  const started = performance.now();
  const all = loadBenchmarkItems(split);
  const { evaluated, skippedModes } = phaseOneItems(all);

  let prepared;
  try {
    prepared = await prepareRun({ split, items: evaluated, mode, args, log });
  } catch (error) {
    if (error instanceof BudgetExhaustedError || error instanceof RateLimitStopError) {
      console.error(`stopped cleanly: ${error.message}`);
      return 3;
    }
    throw error;
  }

  try {
    const results: RetrievalReport["experiments"] = {};
    const summaries = new Map<ExperimentId, ReturnType<typeof summarize>>();
    for (const id of EXPERIMENT_IDS.filter((candidate) => experiments.includes(candidate))) {
      const deps = evalSearchDependencies(prepared.db(EXPERIMENTS[id].disabled), prepared.vectors, prepared.embedder.model);
      const outcomes: ItemOutcome[] = [];
      for (const item of evaluated) outcomes.push((await runItem(item, deps, prepared.lookup, intentOf(id))).outcome);
      const summary = summarize(outcomes);
      summaries.set(id, summary);
      results[id] = { label: EXPERIMENTS[id].label, summary, items: outcomes };
      log(`${id} ${EXPERIMENTS[id].label}: gold-in-pack ${summary.goldInPack.toFixed(3)}, Recall@10 ${summary.recallAt10.toFixed(3)} (${summary.answerable} answerable)`);
    }
    const [e1, e2, e3] = [summaries.get("E1"), summaries.get("E2"), summaries.get("E3")];
    const adoption = e1 && e2 && e3 ? e3AdoptionRule(e1, e2, e3) : { bestSingle: "E1" as const, gainPp: 0, regressions: [], adopt: false };

    const report: RetrievalReport = {
      meta: {
        ticket: "T0054", generatedAt: new Date().toISOString(), split, embedder: prepared.embedder.kind, embeddingModel: prepared.embedder.model,
        buildSources: Object.fromEntries(prepared.entries.map((entry) => [entry.paper.key, entry.build.source])),
        retrievalConfigVersion: RETRIEVAL_CONFIG.version, retrievalConfigHash: retrievalConfigHash(), chunkerVersion: CHUNKER_VERSION,
        items: {
          total: all.length, evaluated: evaluated.length, answerable: evaluated.filter(isAnswerable).length,
          unanswerable: evaluated.filter((item) => !isAnswerable(item)).length, skippedModes,
        },
        verification: verificationStatus(evaluated),
        embedding: prepared.embedStats,
        rpcCalls: Object.fromEntries([...prepared.rpcCalls].sort(([a], [b]) => (a < b ? -1 : 1))),
        elapsedMs: Math.round(performance.now() - started),
        note: prepared.embedder.kind === "fake"
          ? "HARNESS VALIDATION ONLY: dense vectors are a hashed bag of words, so these numbers measure nothing about retrieval quality."
          : verificationStatus(evaluated).unverified > 0
            ? "Live Gemini embeddings, but the benchmark items are not owner-verified yet: the numbers are provisional."
            : "Live Gemini embeddings over owner-verified items.",
      },
      experiments: results,
      adoption,
    };
    const base = `${outDir(args)}retrieval-${split}-${prepared.embedder.kind}`;
    writeJson(`${base}.json`, report);
    writeFileAtomic(`${base}.md`, renderRetrievalMarkdown(report));
    console.log(renderRetrievalMarkdown(report));
    log(`wrote ${base}.json and ${base}.md`);
    return 0;
  } finally {
    await prepared.end();
  }
});
