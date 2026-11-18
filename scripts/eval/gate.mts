/**
 * T0054 Phase 1 exit gate (plan §15): gold-in-pack ≥ 0.75 (E3, answerable items) and citation support ≥ 0.85
 * (owner audit). Prints GO, NO-GO or INCOMPLETE with every check, and exits 0 only for GO.
 *
 *   node scripts/eval/gate.mts                                  # test split, live results (the real gate)
 *   node scripts/eval/gate.mts --split dev --allow-interim      # an interim reading on dev (labelled INTERIM)
 *   node scripts/eval/gate.mts --split dev --fake-embeddings --allow-interim   # harness validation: always INCOMPLETE
 *
 * Reads `<out>/retrieval-<split>-<embedder>.json` and `<out>/generation-<split>-<embedder>/audit-score.json`, or the
 * files given with --retrieval and --audit-score. Reading the test-split result files is allowed without
 * --i-have-verified: they exist only if the owner already ran test with that flag.
 */
import { existsSync } from "node:fs";
import { z } from "zod";
import { UsageError, parseArgs, readJson, runMain } from "./lib/common.ts";
import { phaseOneGate, type GateCitationInput, type GateRetrievalInput } from "./lib/metrics.ts";
import { renderGate } from "./lib/report.ts";
import { outDir } from "./lib/run.ts";

const SplitSchema = z.enum(["dev", "test"]);
const RetrievalFileSchema = z.object({
  meta: z.object({ split: SplitSchema, embedder: z.enum(["gemini", "fake"]), verification: z.object({ unverified: z.int().min(0) }) }),
  experiments: z.object({ E3: z.object({ summary: z.object({ goldInPack: z.number(), answerable: z.int().min(0) }) }) }),
});
const AuditScoreFileSchema = z.object({
  meta: z.object({ split: SplitSchema, generator: z.enum(["gemini", "fake"]), embedder: z.enum(["gemini", "fake"]), verification: z.object({ unverified: z.int().min(0) }) }),
  score: z.object({ supported: z.int().min(0), partial: z.int().min(0), unsupported: z.int().min(0), unjudged: z.int().min(0) }),
});

await runMain(async () => {
  const args = parseArgs(process.argv.slice(2), {
    split: "value", "fake-embeddings": "flag", "allow-interim": "flag", retrieval: "value", "audit-score": "value", out: "value", help: "flag",
  });
  if (args.flags.has("help")) {
    console.log("usage: gate.mts [--split test|dev] [--allow-interim] [--fake-embeddings] [--retrieval file] [--audit-score file] [--out dir]");
    return 0;
  }
  const split = SplitSchema.safeParse(args.values.get("split") ?? "test");
  if (!split.success) throw new UsageError("--split must be dev or test.");
  const embedder = args.flags.has("fake-embeddings") ? "fake" : "gemini";
  const out = outDir(args);
  const retrievalPath = args.values.get("retrieval") ?? `${out}retrieval-${split.data}-${embedder}.json`;
  const auditPath = args.values.get("audit-score") ?? `${out}generation-${split.data}-${embedder}/audit-score.json`;

  let retrieval: GateRetrievalInput | null = null;
  if (existsSync(retrievalPath)) {
    const file = RetrievalFileSchema.parse(readJson(retrievalPath));
    retrieval = {
      split: file.meta.split, embedder: file.meta.embedder, goldInPack: file.experiments.E3.summary.goldInPack,
      answerable: file.experiments.E3.summary.answerable, unverifiedItems: file.meta.verification.unverified,
    };
  }
  let citations: GateCitationInput | null = null;
  if (existsSync(auditPath)) {
    const file = AuditScoreFileSchema.parse(readJson(auditPath));
    const { supported, partial, unsupported, unjudged } = file.score;
    citations = {
      split: file.meta.split, embedder: file.meta.embedder, generator: file.meta.generator, judged: supported + partial + unsupported,
      supported, unjudged, unverifiedItems: file.meta.verification.unverified,
    };
  }
  console.log(`retrieval: ${retrieval ? retrievalPath : `(missing) ${retrievalPath}`}`);
  console.log(`audit score: ${citations ? auditPath : `(missing) ${auditPath}`}`);
  const decision = phaseOneGate(retrieval, citations, args.flags.has("allow-interim"));
  console.log(renderGate(decision));
  return decision.decision === "GO" ? 0 : 1;
});
