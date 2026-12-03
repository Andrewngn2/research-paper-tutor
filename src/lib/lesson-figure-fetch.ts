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

/** A downloaded figure image as stored for reuse, with its decoded size. */
export type StoredFigureImage = FigureImagePart & { bytes: number };
/**
 * Where a paper's extracted figures and downloaded images are kept, so arXiv is asked once per paper, not once per
 * lesson (T0129). Shared by every user: it holds only public arXiv content. Every call may fail; collection then
 * downloads as before.
 */
export type FigureStore = {
  loadFigures(versionedId: string): Promise<ArxivFigure[] | null>;
  saveFigures(versionedId: string, figures: readonly ArxivFigure[]): Promise<void>;
  loadImages(versionedId: string, figureIds: readonly string[]): Promise<StoredFigureImage[]>;
  saveImage(versionedId: string, image: StoredFigureImage): Promise<void>;
};

/** A store call that never fails the lesson: a storage error is logged and `fallback` used. */
async function stored<T>(operation: (() => Promise<T>) | undefined, fallback: T, what: string): Promise<T> {
  if (!operation) return fallback;
  try {
    return await operation();
  } catch (error: unknown) {
    console.warn("Lesson figure store unavailable", { what, reason: error instanceof Error ? error.name : "unknown" });
    return fallback;
  }
}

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

/** The paper's figures: stored ones, or extracted from its arXiv HTML and then stored. Throws when the HTML fails. */
async function paperFigures(versionedId: string, dependencies: { download: Download; store?: FigureStore }, signal: AbortSignal, now: () => number): Promise<ArxivFigure[]> {
  const { store } = dependencies;
  const saved = await stored(store && (() => store.loadFigures(versionedId)), null, "load-figures");
  if (saved) return saved;
  const figures = extractArxivFigures(await paperHtml(versionedId, dependencies.download, signal, now), versionedId);
  // Stored only after a successful download, so a missing or failed HTML page is asked for again next time.
  await stored(store && (() => store.saveFigures(versionedId, figures)), undefined, "save-figures");
  return figures;
}

/** A figure's first image: stored, or downloaded (and then stored). Null when it has none or it cannot be used. */
async function figureImage(
  versionedId: string, figure: ArxivFigure, saved: StoredFigureImage | undefined,
  dependencies: { download: Download; store?: FigureStore }, signal: AbortSignal,
): Promise<StoredFigureImage | null> {
  if (saved) return saved;
  const src = figure.images[0]?.src;
  if (!src || signal.aborted) return null;
  try {
    const bytes = await dependencies.download(src, MAX_IMAGE_BYTES, signal);
    const mimeType = imageTypeOf(bytes);
    if (!mimeType) {
      console.warn("Figure image skipped", { figureId: figure.figureId, reason: "unsupported-type" });
      return null;
    }
    const image = { figureId: figure.figureId, mimeType, base64: Buffer.from(bytes).toString("base64"), bytes: bytes.length };
    const { store } = dependencies;
    await stored(store && (() => store.saveImage(versionedId, image)), undefined, "save-image");
    return image;
  } catch (error: unknown) {
    // This figure goes without an image and is not stored, so a later lesson tries again. Log the reason only (T0108).
    console.warn("Figure image skipped", { figureId: figure.figureId, reason: skipReason(error, signal) });
    return null;
  }
}

/** A section's figures and the first image of each, within one deadline. Never throws. */
export async function collectLessonFigures(
  input: { versionedId: string; members: readonly FigureSectionMember[] },
  dependencies: { download: Download; store?: FigureStore; now?: () => number; budgetMs?: number },
): Promise<CollectedFigures> {
  const signal = AbortSignal.timeout(dependencies.budgetMs ?? FIGURE_BUDGET_MS);
  const now = dependencies.now ?? Date.now;
  const { store } = dependencies;
  let figures: ArxivFigure[] = [];
  const images: FigureImagePart[] = [];
  try {
    figures = figuresForSection(await paperFigures(input.versionedId, dependencies, signal, now), input.members);
    const ids = figures.map(({ figureId }) => figureId);
    const saved = new Map((await stored(store && ids.length > 0 ? () => store.loadImages(input.versionedId, ids) : undefined, [], "load-images"))
      .map((image) => [image.figureId, image]));
    let total = 0;
    for (const figure of figures) {
      const image = await figureImage(input.versionedId, figure, saved.get(figure.figureId), dependencies, signal);
      if (!image) continue;
      if (total + image.bytes > MAX_TOTAL_IMAGE_BYTES) {
        console.warn("Figure image skipped", { figureId: figure.figureId, reason: "over-budget" });
        continue;
      }
      total += image.bytes;
      images.push({ figureId: image.figureId, mimeType: image.mimeType, base64: image.base64 });
    }
  } catch {
    // Keep whatever was collected.
  }
  return { figures, images };
}
