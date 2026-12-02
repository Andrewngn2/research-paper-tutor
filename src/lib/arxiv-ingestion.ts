import { parseArxivUrl } from "./arxiv-url.ts";
import { parseArxivAbsPage, parseArxivHtml, parseArxivMetadata } from "./arxiv-parsers.ts";
import { parseArxivSource } from "./arxiv-source.ts";
import { extractPaperBytes, type PaperExtractionResult } from "./pdf-extraction.ts";
import { splitIntoSections } from "./paper-sections.ts";
import { normalizeResearchPaper, ResearchPaperMetadataSchema, type ResearchPaper } from "./research-paper.ts";
import { ARXIV_METADATA_LIMIT_BYTES, ArxivError, arxivApiQueryUrl, createArxivDownloader, type RequestGate } from "./ingestion/arxiv-fetch.ts";

// The fetch helpers moved to ingestion/arxiv-fetch.ts (T0044); these names stay importable from here.
export { ArxivError, type RequestGate };

export type ArxivStage = "metadata" | "html" | "latex" | "pdf" | "saving";
type Dependencies = {
  fetch?: typeof fetch;
  gate: RequestGate;
  extractPdf?: (filename: string, bytes: Uint8Array, signal: AbortSignal) => Promise<PaperExtractionResult>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  log?: (entry: { event: string; arxivId: string; method: string; code: string }) => void;
};

/** One reusable ingestor; fetch targets are constructed exclusively from validated IDs. */
export function createArxivIngestor(dependencies: Dependencies) {
  const download = createArxivDownloader(dependencies);
  const now = dependencies.now ?? Date.now;
  const cache = new Map<string, { expires: number; paper: ResearchPaper }>();
  const active = new Set<string>();
  const log = dependencies.log ?? ((entry) => console.warn(JSON.stringify(entry)));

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
      let metadata;
      try {
        const metadataBytes = await download(arxivApiQueryUrl(requested.versionedId), ARXIV_METADATA_LIMIT_BYTES, signal);
        try { metadata = ResearchPaperMetadataSchema.parse(parseArxivMetadata(new TextDecoder().decode(metadataBytes), requested)); }
        catch { throw new ArxivError("INVALID_METADATA", "No complete metadata was found for that paper and version. Check the arXiv URL.", 404); }
      } catch (error) {
        // T0117 (F165): when only the export API declines us (403), read the same metadata from the paper's abstract
        // page with one request. Rate limits and Retry-After still stop every further request.
        if (!(error instanceof ArxivError) || error.code !== "ACCESS_DENIED") throw error;
        const page = await download(`https://arxiv.org/abs/${requested.versionedId}`, ARXIV_METADATA_LIMIT_BYTES, signal);
        try { metadata = ResearchPaperMetadataSchema.parse(parseArxivAbsPage(new TextDecoder().decode(page), requested)); }
        catch { throw new ArxivError("INVALID_METADATA", "No complete metadata was found for that paper and version. Check the arXiv URL.", 404); }
      }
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
