/**
 * arXiv fetch helpers shared by the learning-flow importer (`/api/arxiv`, `arxiv-ingestion.ts`) and the research
 * ingestion steps (T0044; plan §5.1–5.2).
 *
 * Every request goes through a {@link RequestGate}. In production that is the global Postgres gate
 * (`acquire_arxiv_request` / `release_arxiv_request`), which keeps at least 3 s between arXiv requests across every
 * instance. Fetch targets are constructed only from validated arXiv IDs, use canonical URLs with `redirect: "error"`,
 * and are read with a size bound and a per-request timeout.
 *
 * The download and gate code moved here unchanged from `arxiv-ingestion.ts` and `arxiv-request-gate.ts`; those files
 * now delegate to it, so `/api/arxiv` behaves as before.
 */
import { setTimeout as delay } from "node:timers/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { load } from "cheerio";
import { parseArxivUrl } from "../arxiv-url.ts";

export class ArxivError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(code: string, message: string, status = 502, retryAfterMs = 3000) { super(message); this.name = "ArxivError"; this.code = code; this.status = status; this.retryAfterMs = retryAfterMs; }
}

export type RequestGate = <T>(operation: () => Promise<T>, signal: AbortSignal) => Promise<T>;

export type ArxivFetchDependencies = {
  fetch?: typeof fetch;
  gate: RequestGate;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** Per-request timeout, covering the whole body read. Defaults to {@link ARXIV_REQUEST_TIMEOUT_MS}. */
  requestTimeoutMs?: number;
};

/** The User-Agent every arXiv request sends. */
export const ARXIV_USER_AGENT = "ExposureResearchTutor/1.0 (user-requested paper reading)";
/** Per-request timeout. */
export const ARXIV_REQUEST_TIMEOUT_MS = 15_000;
/** The pause the gate keeps after a request (§5.1: at least 3 s), unless arXiv asked for longer. */
export const ARXIV_GATE_PAUSE_MS = 3000;
/** Size bound for Atom metadata and abstract pages. */
export const ARXIV_METADATA_LIMIT_BYTES = 2 * 1024 * 1024;

/** The export API query for one exact or unversioned ID (`2401.12345`, `2401.12345v2`, `hep-th/9901001v1`). */
export function arxivApiQueryUrl(versionedId: string): string {
  return `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(versionedId)}`;
}

/** The version-exact abstract page on the programmatic host; it is served without a redirect. */
export function arxivAbsPageUrl(versionedId: string): string {
  return `https://export.arxiv.org/abs/${versionedId}`;
}

export async function readBounded(response: Response, limit: number): Promise<Uint8Array> {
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

/**
 * A gated, bounded downloader. Transient failures (network errors, 5xx) are retried up to three times with 1 s and
 * 2 s pauses; 429, Retry-After, 403 and 404/410 are not retried and carry the cooldown arXiv asked for.
 */
export function createArxivDownloader(dependencies: ArxivFetchDependencies) {
  const fetcher = dependencies.fetch ?? fetch;
  const sleep = dependencies.sleep ?? (async (ms, signal) => { await delay(ms, undefined, { signal }); });
  const now = dependencies.now ?? Date.now;
  const requestTimeoutMs = dependencies.requestTimeoutMs ?? ARXIV_REQUEST_TIMEOUT_MS;

  return async function download(url: string, limit: number, signal: AbortSignal): Promise<Uint8Array> {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try {
        return await dependencies.gate(async () => {
          const response = await fetcher(url, {
            redirect: "error", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
            headers: { "User-Agent": ARXIV_USER_AGENT, Accept: "*/*" },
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
  };
}

export type ArxivRequestGateOptions = {
  /** Minimum pause after each request. Defaults to {@link ARXIV_GATE_PAUSE_MS}. */
  pauseMs?: number;
  /** How long to wait for the gate before giving up with `GATE_BUSY`. */
  waitMs?: number;
};

/**
 * The global arXiv request gate (§5.1) on the given service-role client: one request at a time across every
 * instance, with at least `pauseMs` after each one, or longer when arXiv asked for a cooldown.
 */
export function createArxivRequestGate(client: SupabaseClient, options: ArxivRequestGateOptions = {}): RequestGate {
  const minimumPause = options.pauseMs ?? ARXIV_GATE_PAUSE_MS;
  const waitMs = options.waitMs ?? 12_000;
  return async (operation, signal) => {
    const token = crypto.randomUUID();
    const deadline = Date.now() + waitMs;
    while (true) {
      signal.throwIfAborted();
      const { data, error } = await client.rpc("acquire_arxiv_request", { p_token: token }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      if (error) throw new ArxivError("GATE_UNAVAILABLE", "arXiv retrieval is temporarily unavailable. Try again later or upload a PDF.", 503);
      if (data === true) break;
      if (Date.now() >= deadline) throw new ArxivError("GATE_BUSY", "arXiv retrieval is busy or cooling down. Please try again later.", 429);
      await delay(500, undefined, { signal });
    }
    let pause = minimumPause;
    try { signal.throwIfAborted(); return await operation(); }
    catch (error) { if (error instanceof ArxivError) pause = Math.max(pause, error.retryAfterMs); throw error; }
    finally {
      // Cleanup deliberately uses its own deadline after user cancellation.
      const { error } = await client.rpc("release_arxiv_request", { p_token: token, p_pause_ms: pause }).abortSignal(AbortSignal.timeout(5000));
      if (error) console.warn(JSON.stringify({ event: "arxiv_lease_release_failed" }));
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Version-exact abstract page (license and withdrawal)
// ---------------------------------------------------------------------------------------------------------------

/**
 * License URLs accepted from an abstract page: arXiv's own licenses and Creative Commons licenses or public-domain
 * dedications. Anything else is not recorded, so `license_url` is null ("unknown"), which later delivery code must
 * treat like the most restrictive license.
 */
const LICENSE_URL_PATTERN = /^https?:\/\/(?:www\.)?(?:arxiv\.org\/licenses\/|creativecommons\.org\/(?:licenses|publicdomain)\/)[A-Za-z0-9._/-]{1,200}$/;

export type ArxivAbsPageFacts = {
  /** The license link of this exact version, or null when none (or none recognized) is shown. */
  licenseUrl: string | null;
  /** The version is a withdrawal: arXiv offers no full text for it. */
  withdrawn: boolean;
};

/**
 * Reads the facts the export API does not carry from a version-exact abstract page (§5.1: licenses can differ per
 * version; a withdrawal is a new version without full text). Throws when the page names a different version.
 */
export function parseArxivAbsPage(html: string, versionedId: string): ArxivAbsPageFacts {
  const $ = load(html);
  const pageUrl = $('meta[property="og:url"]').attr("content");
  if (pageUrl !== undefined) {
    let pageVersion: string | null = null;
    try { pageVersion = parseArxivUrl(pageUrl).versionedId; } catch { pageVersion = null; }
    if (pageVersion !== versionedId) throw new Error("The abstract page does not match the requested paper version.");
  }
  const fullText = $(".full-text");
  const withdrawn = fullText.find("a.download-pdf").length === 0
    && fullText.find("li").toArray().some((item) => $(item).text().trim().toLowerCase() === "withdrawn");
  const href = $(".abs-license a[href]").first().attr("href")?.trim() ?? "";
  return { licenseUrl: !withdrawn && LICENSE_URL_PATTERN.test(href) ? href : null, withdrawn };
}
