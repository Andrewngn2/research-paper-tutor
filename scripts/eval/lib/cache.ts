/**
 * Append-only on-disk caches for the harness (plan §12.5: "query embeddings are cached in `.eval-cache/` … so re-runs
 * cost no quota"). One JSON line per entry, `{"k": key, "v": value}`, appended as soon as a provider call returns,
 * so an interrupted or budget-stopped run keeps everything it paid for. A torn last line is ignored on load.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { documentEmbeddingText, queryEmbeddingText } from "../../../src/lib/retrieval/embeddings.ts";
import { sha256Hex } from "./common.ts";

export class JsonlCache<V> {
  readonly path: string;
  readonly #schema: z.ZodType<V>;
  readonly #entries = new Map<string, V>();

  constructor(path: string, schema: z.ZodType<V>) {
    this.path = path;
    this.#schema = schema;
    if (!existsSync(path)) return;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue; // a line torn by an interrupted write
      }
      const entry = z.object({ k: z.string().min(1), v: schema }).safeParse(parsed);
      if (entry.success) this.#entries.set(entry.data.k, entry.data.v);
    }
  }

  get size(): number {
    return this.#entries.size;
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  get(key: string): V | undefined {
    return this.#entries.get(key);
  }

  set(key: string, value: V): void {
    const valid = this.#schema.parse(value);
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify({ k: key, v: valid })}\n`);
    this.#entries.set(key, valid);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Embedding cache keys
// ---------------------------------------------------------------------------------------------------------------

export type EmbeddingTemplate = "document" | "query";

/**
 * A short ID of the shipped prefix template (`documentEmbeddingText` / `queryEmbeddingText`, plan §6.3), rendered with
 * placeholders. Changing a prefix in the shipped code changes the ID, so old vectors are never reused for new text.
 */
export function templateId(template: EmbeddingTemplate): string {
  const rendered = template === "document" ? documentEmbeddingText("\u0000title", "\u0000header", "\u0000text") : queryEmbeddingText("\u0000question");
  return `${template}:${sha256Hex(rendered).slice(0, 12)}`;
}

/** The cache key: (space, model, prefix template, sha256 of the exact text sent). */
export function embeddingCacheKey(space: { readonly id: string }, model: string, template: EmbeddingTemplate, text: string): string {
  return sha256Hex(JSON.stringify([space.id, model, templateId(template), sha256Hex(text)]));
}

export const VectorSchema = z.array(z.number().refine(Number.isFinite)).min(1);

/** One cache file per embedding model, so fake and real vectors never share a file. */
export function embeddingCachePath(cacheDir: string, model: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new RangeError("Unexpected model name.");
  return `${cacheDir}embeddings/${model}.jsonl`;
}
