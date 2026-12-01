// Server-only: downloads a paper's arXiv HTML and its figures' images. Never import this from a client component.
import { extractArxivFigures, figuresForSection, type ArxivFigure, type FigureSectionMember } from "./lesson-figures.ts";

export const FIGURE_BUDGET_MS = 20_000;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_HTML_BYTES = 10 * 1024 * 1024;
const HTML_CACHE_TTL_MS = 30 * 60 * 1000;
const HTML_CACHE_MAX_ENTRIES = 10;

export type FigureImagePart = { figureId: string; mimeType: "image/png" | "image/jpeg" | "image/webp"; base64: string };
export type CollectedFigures = { figures: ArxivFigure[]; images: FigureImagePart[] };
type Download = (url: string, limit: number, signal: AbortSignal) => Promise<Uint8Array>;

const htmlCache = new Map<string, { html: string; at: number }>();

export function clearFigureHtmlCacheForTests(): void {
  htmlCache.clear();
}

/** The image type from magic bytes, or null when it is not PNG, JPEG or WebP. */
export function imageTypeOf(bytes: Uint8Array): FigureImagePart["mimeType"] | null {
  const startsWith = (signature: number[], offset = 0) => bytes.length >= offset + signature.length && signature.every((value, index) => bytes[offset + index] === value);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

async function paperHtml(versionedId: string, download: Download, signal: AbortSignal, now: () => number): Promise<string> {
  const cached = htmlCache.get(versionedId);
  if (cached && now() - cached.at < HTML_CACHE_TTL_MS) return cached.html;
  const html = new TextDecoder().decode(await download(`https://arxiv.org/html/${versionedId}`, MAX_HTML_BYTES, signal));
  htmlCache.delete(versionedId);
  while (htmlCache.size >= HTML_CACHE_MAX_ENTRIES) {
    const oldest = htmlCache.keys().next();
    if (oldest.done) break;
    htmlCache.delete(oldest.value);
  }
  htmlCache.set(versionedId, { html, at: now() });
  return html;
}

function skipReason(error: unknown, signal: AbortSignal): string {
  if (signal.aborted) return "out-of-time";
  if (error instanceof Error && "code" in error && typeof error.code === "string") return error.code;
  return "download-failed";
}

/** A section's figures and the first image of each, within one deadline. Never throws. */
export async function collectLessonFigures(
  input: { versionedId: string; members: readonly FigureSectionMember[] },
  dependencies: { download: Download; now?: () => number; budgetMs?: number },
): Promise<CollectedFigures> {
  const signal = AbortSignal.timeout(dependencies.budgetMs ?? FIGURE_BUDGET_MS);
  const now = dependencies.now ?? Date.now;
  let figures: ArxivFigure[] = [];
  const images: FigureImagePart[] = [];
  try {
    const html = await paperHtml(input.versionedId, dependencies.download, signal, now);
    figures = figuresForSection(extractArxivFigures(html, input.versionedId), input.members);
    let total = 0;
    for (const figure of figures) {
      if (signal.aborted) break;
      const src = figure.images[0]?.src;
      if (!src) continue;
      try {
        const bytes = await dependencies.download(src, MAX_IMAGE_BYTES, signal);
        const mimeType = imageTypeOf(bytes);
        if (!mimeType || total + bytes.length > MAX_TOTAL_IMAGE_BYTES) {
          console.warn("Figure image skipped", { figureId: figure.figureId, reason: mimeType ? "over-budget" : "unsupported-type" });
          continue;
        }
        total += bytes.length;
        images.push({ figureId: figure.figureId, mimeType, base64: Buffer.from(bytes).toString("base64") });
      } catch (error: unknown) {
        // This figure goes without an image. Log the reason only (T0108).
        console.warn("Figure image skipped", { figureId: figure.figureId, reason: skipReason(error, signal) });
      }
    }
  } catch {
    // Keep whatever was collected.
  }
  return { figures, images };
}
