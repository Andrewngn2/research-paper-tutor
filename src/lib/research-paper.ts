import { z } from "zod";
import { isArxivId } from "./arxiv-url.ts";
import { plainTitle } from "./math-segments.ts";
import { splitIntoSections, type PaperSection } from "./paper-sections.ts";

export const MAX_RESEARCH_TEXT = 1_000_000;
export const ResearchPaperMetadataSchema = z.object({
  // Used to build arxiv.org paths (T0093). Saved metadata whose id is not an arXiv id still loads, without the id.
  arxivId: z.string().max(80).refine(isArxivId).optional().catch(undefined),
  version: z.string().regex(/^v[1-9]\d*$/).optional(),
  title: z.string().min(1).max(2000),
  authors: z.array(z.string().min(1).max(500)).max(5000),
  abstract: z.string().max(50_000),
  publishedAt: z.string().datetime({ offset: true }).optional(),
  updatedAt: z.string().datetime({ offset: true }).optional(),
  sourceUrl: z.string().url().optional(),
  categories: z.array(z.string().max(100)).max(100),
  urls: z.array(z.string().url()).max(20),
  extractionMethod: z.enum(["arxiv_html", "arxiv_latex", "pdf", "abstract_only"]),
  fullTextAvailable: z.boolean(),
  warnings: z.array(z.string().max(500)).max(10),
}).strict().refine((value) => value.fullTextAvailable === (value.extractionMethod !== "abstract_only"), "Inconsistent full-text status");

export type ResearchPaperMetadata = z.infer<typeof ResearchPaperMetadataSchema>;
export type ResearchPaper = { metadata: ResearchPaperMetadata; sections: PaperSection[]; text: string };

/** A common contract for local PDFs and all arXiv extraction formats. */
export function normalizeResearchPaper(metadata: ResearchPaperMetadata, sections: Pick<PaperSection, "title" | "content">[]): ResearchPaper {
  const source = ResearchPaperMetadataSchema.parse(metadata);
  // The id and the paper text keep the source heading; only the shown title becomes plain symbols (F106).
  const kept = sections.filter((section) => section.content.trim()).map((section) => ({ raw: section.title, heading: section.title.trim().slice(0, 200) || "Full text", content: section.content.trim() }));
  const normalized = kept.map(({ raw, heading, content }, index) => ({
    id: `section-${index + 1}-${raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 70) || "text"}`,
    order: index + 1,
    title: plainTitle(heading).slice(0, 200) || "Full text",
    content,
  }));
  const text = kept.map(({ heading, content }) => `${heading}\n${content}`).join("\n\n");
  if (!normalized.length || normalized.length > 1000 || text.length > MAX_RESEARCH_TEXT) throw new Error("The paper is empty or exceeds the extraction limit.");
  return { metadata: source, sections: normalized, text };
}

export function researchPaperFromPdf(filename: string, text: string): ResearchPaper {
  const paper = normalizeResearchPaper({ title: filename, authors: [], abstract: "", categories: [], urls: [], extractionMethod: "pdf", fullTextAvailable: true, warnings: [] }, splitIntoSections(text));
  // Preserve existing exact-text identities for repeat local uploads.
  return { ...paper, text, sections: splitIntoSections(text) };
}
