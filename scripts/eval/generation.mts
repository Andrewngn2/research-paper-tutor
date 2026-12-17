/**
 * T0054 generation sample and owner audit (plan §12.3 generation metrics, §12.5 `generation.mts`).
 *
 *   node scripts/eval/generation.mts run --fake-embeddings              # harness validation: fake vectors + fake generator
 *   node --env-file=.env.local scripts/eval/generation.mts run --live   # Gemini: 20 dev items (stratified), ≤ 40 calls
 *   node scripts/eval/generation.mts score                              # after the owner filled audit.csv
 *   … run --live --split test --i-have-verified                        # the gate's test-split sample
 *
 * `run` answers a deterministic, category-stratified sample of `ask` items with the shipped pipeline (hybrid search,
 * evidence assembly, `answerWithEvidence()` with its citation validation and single repair), paced at
 * --generate-per-minute (default 10) and stopped cleanly at --max-generate-calls (default 2 × --limit). It writes
 * `<out>/generation-<split>-<embedder>/` with `answers.json`, `summary.json` (automatic metrics), `audit.csv` (for
 * the owner) and `audit.md` (readable). It refuses to overwrite an audit sheet that already has owner judgements.
 * `score` reads the filled `audit.csv` and writes `audit-score.json`, which gate.mts uses.
 */
import { existsSync, readFileSync } from "node:fs";
import { loadBenchmarkItems, phaseOneItems, resolveSplit, stratifiedSample, verificationStatus, type Split } from "./lib/benchmark.ts";
import type { BenchmarkItem } from "../../src/lib/research/contracts.ts";
import { auditRows, parseAuditCsv, scoreAudit, toCsv } from "./lib/audit.ts";
import { JsonlCache } from "./lib/cache.ts";
import { CACHE_DIR, UsageError, intOption, parseArgs, readJson, runMain, writeFileAtomic, writeJson } from "./lib/common.ts";
import { evalSearchDependencies } from "./lib/evaluate.ts";
import {
  EVAL_DEFAULT_GEMINI_MODEL, GenerationCacheValueSchema, cachedGenerate, fakeGenerator, geminiGenerator, generateForItem, renderAuditMarkdown,
  summarizeGeneration, toAuditItem, type GenerationRecord, type Generator,
} from "./lib/generate.ts";
import { BudgetExhaustedError, Pacer, RateLimitStopError } from "./lib/pacer.ts";
import { DEFAULT_GENERATE_PER_MINUTE, DEFAULT_GENERATION_SAMPLE, RUN_OPTIONS, outDir, prepareRun, runMode, type PreparedRun } from "./lib/run.ts";

const log = (line: string) => console.error(line);

const OPTIONS = { ...RUN_OPTIONS, limit: "value", model: "value", "generate-per-minute": "value", "max-generate-calls": "value", audit: "value", "overwrite-audit": "flag" } as const;

function sampleDir(out: string, split: string, embedder: string): string {
  return `${out}generation-${split}-${embedder}/`;
}

function generatorFor(kind: "fake" | "live", model: string | undefined): Generator {
  if (kind === "fake") return fakeGenerator();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new UsageError("--live needs GEMINI_API_KEY in the environment.");
  return geminiGenerator(apiKey, model ?? process.env.GEMINI_MODEL?.trim() ?? EVAL_DEFAULT_GEMINI_MODEL);
}

async function run(args: ReturnType<typeof parseArgs>): Promise<number> {
  const mode = runMode(args);
  if (mode === "dry-run") throw new UsageError("For the cost estimate run: node scripts/eval/retrieval.mts --dry-run --full");
  const split = resolveSplit(args.values.get("split"), args.flags.has("i-have-verified"));
  const limit = intOption(args, "limit", DEFAULT_GENERATION_SAMPLE, 1);
  const evaluated = phaseOneItems(loadBenchmarkItems(split)).evaluated;
  const sample = stratifiedSample(evaluated, limit);
  const generator = generatorFor(mode, args.values.get("model"));
  const fake = generator.kind === "fake";
  const pacer = new Pacer({
    label: "generation calls",
    perMinute: intOption(args, "generate-per-minute", fake ? 1_000_000 : DEFAULT_GENERATE_PER_MINUTE, 1),
    budget: intOption(args, "max-generate-calls", fake ? Number.MAX_SAFE_INTEGER : 2 * sample.length),
  });
  const dir = sampleDir(outDir(args), split, mode === "fake" ? "fake" : "gemini");
  if (existsSync(`${dir}audit.csv`) && !args.flags.has("overwrite-audit")) {
    const score = scoreAudit(parseAuditCsv(readFileSync(`${dir}audit.csv`, "utf8")));
    if (score.answersJudged > 0 || score.shownCitations - score.unjudged > 0) {
      throw new UsageError(`${dir}audit.csv already has owner judgements; move it away or pass --overwrite-audit.`);
    }
  }

  // Only the sample's queries are needed; prepareRun embeds what the cache lacks and indexes the split's papers.
  let prepared;
  try {
    prepared = await prepareRun({ split, items: sample, corpusItems: evaluated, mode, args, log });
  } catch (error) {
    if (error instanceof BudgetExhaustedError || error instanceof RateLimitStopError) { console.error(`stopped cleanly: ${error.message}`); return 3; }
    throw error;
  }
  try {
    return await generateSample(prepared, { sample, split, generator, pacer, dir });
  } finally {
    await prepared.end();
  }
}

async function generateSample(
  prepared: PreparedRun,
  { sample, split, generator, pacer, dir }: { sample: BenchmarkItem[]; split: Split; generator: Generator; pacer: Pacer; dir: string },
): Promise<number> {
  const db = prepared.db();
  const deps = evalSearchDependencies(db, prepared.vectors, prepared.embedder.model);
  const cache = new JsonlCache(`${CACHE_DIR}generations/${generator.model}.jsonl`, GenerationCacheValueSchema);
  const counter = { calls: 0, cached: 0 };
  const generate = cachedGenerate(generator, cache, pacer, counter);
  const records: GenerationRecord[] = [];
  for (const item of sample) {
    // An answer may need a repair call: start an item only when two calls fit, so a repair is never cut by the budget.
    if (!pacer.fits(2)) {
      console.error(`stopped cleanly before ${item.id}: the generation budget (${pacer.budget}) cannot cover another answer. ${records.length}/${sample.length} answered; re-run to continue (cached answers are reused).`);
      return 3;
    }
    try {
      records.push(await generateForItem(item, deps, db, prepared.lookup, generate));
    } catch (error) {
      if (error instanceof RateLimitStopError || error instanceof BudgetExhaustedError) {
        console.error(`stopped cleanly at ${item.id}: ${error.message}`);
        return 3;
      }
      throw error;
    }
    const last = records[records.length - 1];
    log(`${item.id}: ${last.outcome}, ${last.citations.shown} shown / ${last.citations.rejected} rejected citations, ${last.calls} call(s)`);
  }
  const meta = { split, generator: generator.kind, model: generator.model, embedder: prepared.embedder.kind };
  const summary = summarizeGeneration(records);
  writeJson(`${dir}answers.json`, { meta: { ...meta, generatedAt: new Date().toISOString(), verification: verificationStatus(sample) }, records });
  writeJson(`${dir}summary.json`, { meta: { ...meta, newProviderCalls: counter.calls, cachedGenerations: counter.cached, verification: verificationStatus(sample) }, summary });
  writeFileAtomic(`${dir}audit.csv`, toCsv(auditRows(records.map(toAuditItem))));
  writeFileAtomic(`${dir}audit.md`, renderAuditMarkdown(records, meta));
  console.log(JSON.stringify({ ...meta, newProviderCalls: counter.calls, cachedGenerations: counter.cached, summary }, null, 1));
  log(`wrote ${dir}{answers.json,summary.json,audit.csv,audit.md}`);
  return 0;
}

function score(args: ReturnType<typeof parseArgs>): number {
  const split = resolveSplit(args.values.get("split"), args.flags.has("i-have-verified"));
  const embedder = args.flags.has("fake-embeddings") ? "fake" : "gemini";
  const dir = sampleDir(outDir(args), split, embedder);
  const path = args.values.get("audit") ?? `${dir}audit.csv`;
  if (!existsSync(path)) throw new UsageError(`No audit sheet at ${path}; run generation.mts run first.`);
  const result = scoreAudit(parseAuditCsv(readFileSync(path, "utf8")));
  const answers = readJson(`${dir}answers.json`);
  const meta = typeof answers === "object" && answers !== null && "meta" in answers ? answers.meta : null;
  writeJson(`${dir}audit-score.json`, { meta, audit: path, score: result });
  console.log(JSON.stringify({ meta, score: result }, null, 1));
  if (result.invalid.length > 0) console.error(`${result.invalid.length} cells have values that are not allowed (they count as unjudged).`);
  return 0;
}

await runMain(async () => {
  const args = parseArgs(process.argv.slice(2), OPTIONS);
  const command = args.positional[0] ?? "run";
  if (args.flags.has("help")) {
    console.log("usage: generation.mts run (--fake-embeddings | --live) [--split dev|test --i-have-verified] [--limit 20] [--model m] [--generate-per-minute 10] [--max-generate-calls 40] [--out dir]\n       generation.mts score [--split …] [--fake-embeddings] [--audit path]");
    return 0;
  }
  if (command === "run") return run(args);
  if (command === "score") return score(args);
  throw new UsageError(`Unknown command ${command}.`);
});
