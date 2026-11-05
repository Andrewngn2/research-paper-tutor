import { setTimeout as delay } from "node:timers/promises";
import { parseArxivUrl } from "./arxiv-url.ts";
import { parseArxivHtml, parseArxivMetadata } from "./arxiv-parsers.ts";
import { parseArxivSource } from "./arxiv-source.ts";
import { extractPaperBytes, type PaperExtractionResult } from "./pdf-extraction.ts";
import { splitIntoSections } from "./paper-sections.ts";
import { normalizeResearchPaper, ResearchPaperMetadataSchema, type ResearchPaper } from "./research-paper.ts";

export class ArxivError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(code: string, message: string, status = 502, retryAfterMs = 3000) { super(message); this.name = "ArxivError"; this.code = code; this.status = status; this.retryAfterMs = retryAfterMs; }
}
export type ArxivStage = "metadata" | "html" | "latex" | "pdf" | "saving";
export type RequestGate = <T>(operation: () => Promise<T>, signal: AbortSignal) => Promise<T>;
type Dependencies = {
  fetch?: typeof fetch;
  gate: RequestGate;
  extractPdf?: (filename: string, bytes: Uint8Array, signal: AbortSignal) => Promise<PaperExtractionResult>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  log?: (entry: { event: string; arxivId: string; method: string; code: string }) => void;
};

async function readBounded(response: Response, limit: number): Promise<Uint8Array> {
  if (Number(response.headers.get("content-length")) > limit) { await response.body?.cancel(); throw new ArxivError("TOO_LARGE", "The arXiv download exceeds the size limit."); }
  const reader = response.body?.getReader();
  if (!reader) throw new ArxivError("EMPTY_RESPONSE", "arXiv returned an empty download.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new ArxivError("TOO_LARGE", "The arXiv download exceeds the size limit."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

/** One reusable ingestor; fetch targets are constructed exclusively from validated IDs. */
export function createArxivIngestor(dependencies: Dependencies) {
  const fetcher = dependencies.fetch ?? fetch;
  const sleep = dependencies.sleep ?? (async (ms, signal) => { await delay(ms, undefined, { signal }); });
  const now = dependencies.now ?? Date.now;
  const cache = new Map<string, { expires: number; paper: ResearchPaper }>();
  const active = new Set<string>();
  const log = dependencies.log ?? ((entry) => console.warn(JSON.stringify(entry)));

  async function download(url: string, limit: number, signal: AbortSignal): Promise<Uint8Array> {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try {
        return await dependencies.gate(async () => {
          const response = await fetcher(url, {
            redirect: "error", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            headers: { "User-Agent": "ExposureResearchTutor/1.0 (user-requested paper reading)", Accept: "*/*" },
          });
          if (!response.ok) {
            await response.body?.cancel();
            const retryHeader = response.headers.get("retry-after");
            const retryDelay = retryHeader ? (/^\d+$/.test(retryHeader) ? Number(retryHeader) * 1000 : Date.parse(retryHeader) - now()) : 60_000;
            const cooldown = Number.isFinite(retryDelay) ? Math.max(3000, Math.min(604800000, retryDelay)) : 60_000;
            if (response.status === 429) throw new ArxivError("RATE_LIMITED", "arXiv is rate limiting requests. Please try again later.", 429, cooldown);
            if ([404, 410].includes(response.status)) throw new ArxivError("NOT_AVAILABLE", "This paper format is unavailable on arXiv.", 404);
            if (response.status === 403) throw new ArxivError("ACCESS_DENIED", "arXiv declined automated access. Try again later or upload a PDF.", 503);
            // Do not retry before a server's Retry-After instruction.
            if (retryHeader) throw new ArxivError("RETRY_LATER", "arXiv requested a pause. Please try again later.", 503, cooldown);
            throw new ArxivError(response.status >= 500 ? "UPSTREAM_UNAVAILABLE" : "UPSTREAM_ERROR", "arXiv could not complete this request.");
          }
          return readBounded(response, limit);
        }, signal);
      } catch (error) {
        signal.throwIfAborted();
        const transient = !(error instanceof ArxivError) || error.code === "UPSTREAM_UNAVAILABLE";
        if (!transient || attempt === 2) throw error instanceof ArxivError ? error : new ArxivError("NETWORK_ERROR", "arXiv could not be reached or the download timed out. Try again or upload a PDF.");
        await sleep(1000 * 2 ** attempt, signal);
      }
    }
    throw new ArxivError("NETWORK_ERROR", "arXiv could not be reached.");
  }

  return async function ingestArxiv(url: string, signal: AbortSignal, progress: (stage: ArxivStage) => void = () => {}): Promise<ResearchPaper> {
    let requested;
    try { requested = parseArxivUrl(url); } catch (error) { throw new ArxivError("INVALID_URL", error instanceof Error ? error.message : "Invalid arXiv URL.", 400); }
    signal.throwIfAborted();
    for (const [key, item] of cache) if (item.expires <= now()) cache.delete(key);
    const cached = cache.get(requested.versionedId);
    if (cached) return structuredClone(cached.paper);
    if (active.has(requested.versionedId)) throw new ArxivError("IMPORT_IN_PROGRESS", "This paper is already being retrieved. Try again shortly.", 409);
    active.add(requested.versionedId);
    try {
      progress("metadata");
      const metadataBytes = await download(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(requested.versionedId)}`, 2 * 1024 * 1024, signal);
      let metadata;
      try { metadata = ResearchPaperMetadataSchema.parse(parseArxivMetadata(new TextDecoder().decode(metadataBytes), requested)); }
      catch { throw new ArxivError("INVALID_METADATA", "No complete metadata was found for that paper and version. Check the arXiv URL.", 404); }
      const versionedId = `${metadata.arxivId}${metadata.version}`;
      const versionCached = cache.get(versionedId);
      if (versionCached) return structuredClone(versionCached.paper);
      let paper: ResearchPaper | undefined;
      const formats = ["html", "latex", "pdf"] as const;
      for (const format of formats) {
        signal.throwIfAborted();
        progress(format);
        try {
          const path = format === "latex" ? "e-print" : format;
          const host = format === "html" ? "arxiv.org" : "export.arxiv.org";
          const bytes = await download(`https://${host}/${path}/${versionedId}`, (format === "html" ? 10 : 20) * 1024 * 1024, signal);
          let sections;
          if (format === "html") sections = parseArxivHtml(new TextDecoder().decode(bytes));
          else if (format === "latex") sections = parseArxivSource(bytes);
          else {
            if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("The download is not a PDF.");
            const extracted = await (dependencies.extractPdf ?? ((name, data, extractionSignal) => extractPaperBytes(name, data, { signal: extractionSignal, maxPages: 500, maxCharacters: 1_000_000 })))(`${versionedId}.pdf`, bytes, signal);
            if (extracted.status !== "success" || extracted.text.trim().length < 500 || extracted.text.trim() === metadata.abstract.trim()) throw new Error("No usable full PDF text.");
            sections = splitIntoSections(extracted.text);
          }
          paper = normalizeResearchPaper({ ...metadata, extractionMethod: format === "html" ? "arxiv_html" : format === "latex" ? "arxiv_latex" : "pdf", fullTextAvailable: true }, sections);
          break;
        } catch (error) {
          signal.throwIfAborted();
          log({ event: "arxiv_extraction_failed", arxivId: versionedId, method: format, code: error instanceof ArxivError ? error.code : "UNUSABLE_CONTENT" });
          if (error instanceof ArxivError && ["RATE_LIMITED", "ACCESS_DENIED", "RETRY_LATER", "GATE_UNAVAILABLE", "GATE_BUSY"].includes(error.code)) throw error;
        }
      }
      paper ??= normalizeResearchPaper({ ...metadata, warnings: ["Full text could not be extracted. Questions use only the abstract; upload a readable PDF for fuller coverage."] }, [{ title: "Abstract (abstract-only analysis)", content: metadata.abstract }]);
      signal.throwIfAborted();
      // Failed full-text retrieval is cached briefly, allowing later recovery.
      const ttl = paper.metadata.fullTextAvailable ? 24 * 60 * 60 * 1000 : 60_000;
      cache.set(versionedId, { expires: now() + ttl, paper });
      cache.set(requested.versionedId, { expires: now() + Math.min(ttl, requested.version ? ttl : 15 * 60_000), paper });
      while (cache.size > 16) cache.delete(cache.keys().next().value!);
      return structuredClone(paper);
    } finally { active.delete(requested.versionedId); }
  };
}
