/**
 * The T0041 benchmark items for the harness (plan §12.2): loading with the shipped Zod schema, the test-split guard,
 * the Phase 1 item selection and the deterministic generation sample.
 *
 * The test split is never read for a run unless the caller passes `--split test --i-have-verified` (plan §12.1:
 * parameters are tuned on dev only; the owner verifies items before test numbers mean anything).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BenchmarkItemSchema, type BenchmarkCategory, type BenchmarkItem } from "../../../src/lib/research/contracts.ts";
import { BENCHMARK_DIR, UsageError } from "./common.ts";

export type Split = "dev" | "test";

export const paperKey = (paper: { arxivId: string; version: number }) => `${paper.arxivId}v${paper.version}`;

/**
 * The split a run may read. `test` requires `iHaveVerified`; otherwise this throws before the file is opened.
 */
export function resolveSplit(value: string | undefined, iHaveVerified: boolean): Split {
  const split = value ?? "dev";
  if (split !== "dev" && split !== "test") throw new UsageError("--split must be dev or test.");
  if (split === "test" && !iHaveVerified) {
    throw new UsageError("The test split runs only with --i-have-verified, after the owner has verified the benchmark items (fixtures/research/benchmark/README.md). Tune on dev only.");
  }
  return split;
}

export function loadBenchmarkItems(split: Split): BenchmarkItem[] {
  const lines = readFileSync(`${BENCHMARK_DIR}v0/${split}.jsonl`, "utf8").split("\n").filter((line) => line.trim().length > 0);
  return lines.map((line, index) => {
    const parsed = BenchmarkItemSchema.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`${split}.jsonl line ${index + 1}: ${parsed.error.message}`);
    if (parsed.data.split !== split) throw new Error(`${split}.jsonl line ${index + 1} is in split ${parsed.data.split}.`);
    return parsed.data;
  });
}

/**
 * Phase 1 evaluates the `ask` mode only: it is the one mode the shipped route answers (T0051). Selection modes
 * (explain_selection, find_support, explain_equation, critique, custom, compare_selection) need the Phase 3
 * selection-aware retrieval (T0060+), so their items are counted but not run.
 */
export function phaseOneItems(items: readonly BenchmarkItem[]): { evaluated: BenchmarkItem[]; skippedModes: Record<string, number> } {
  const evaluated: BenchmarkItem[] = [];
  const skippedModes: Record<string, number> = {};
  for (const item of items) {
    if (item.mode === "ask") evaluated.push(item);
    else skippedModes[item.mode] = (skippedModes[item.mode] ?? 0) + 1;
  }
  return { evaluated, skippedModes };
}

export const isAnswerable = (item: BenchmarkItem) => !item.gold.expectAbstention && item.gold.spans.length > 0;

/** The papers a split's items use, sorted. */
export function papersOf(items: readonly BenchmarkItem[]): string[] {
  return [...new Set(items.flatMap((item) => item.papers.map(paperKey)))].sort();
}

/**
 * A deterministic, category-stratified sample: categories in name order, items within a category ordered by
 * sha256(id) (a fixed shuffle, so papers mix instead of following ID order), taken round-robin until `limit`. Every
 * category present gets at least one item when `limit` allows, so unanswerable, injection and conflicting items are
 * always in a 20-item sample.
 */
export function stratifiedSample(items: readonly BenchmarkItem[], limit: number): BenchmarkItem[] {
  const groups = new Map<BenchmarkCategory, BenchmarkItem[]>();
  const order = (item: BenchmarkItem) => createHash("sha256").update(item.id).digest("hex");
  for (const item of [...items].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))) {
    groups.set(item.category, [...(groups.get(item.category) ?? []), item]);
  }
  const queues = [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, group]) => group);
  const sample: BenchmarkItem[] = [];
  for (let round = 0; sample.length < limit && queues.some((queue) => queue.length > round); round += 1) {
    for (const queue of queues) {
      if (sample.length >= limit) break;
      if (queue.length > round) sample.push(queue[round]);
    }
  }
  return sample;
}

/** Counts of verified and unverified items; the gate refuses GO while any evaluated item is unverified. */
export function verificationStatus(items: readonly BenchmarkItem[]): { verified: number; unverified: number } {
  const verified = items.filter((item) => item.verified).length;
  return { verified, unverified: items.length - verified };
}
