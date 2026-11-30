// Pure request building for the lesson call, kept apart from gemini.ts so it can be tested without the server.
import { BEGINNER_PROMPT } from "./beginner-lesson.ts";
import { GeminiInvalidResponseError, GeminiProviderError } from "./gemini-errors.ts";
import type { SectionGuideRequest } from "./guides.ts";
import type { FigureImagePart } from "./lesson-figure-fetch.ts";
import type { ArxivFigure } from "./lesson-figures.ts";

export type GuideFigureInput = { figures: ArxivFigure[]; images: FigureImagePart[] };
export type GuideAttempt = "first" | "repair" | "no-images";
export type GuidePart = { text: string } | { inlineData: { mimeType: string; data: string } };

const REPAIR_INSTRUCTION = "The previous result failed validation. Check exact quotes, that every vocabulary term is copied exactly as it is written in the section, distinct choices, lengths and suitability. Return the complete corrected lesson.";

/** True when an attempt in this mode carries image parts. */
export function sendsImages(figures: GuideFigureInput | null, mode: GuideAttempt): boolean {
  return mode === "first" && (figures?.figures.length ?? 0) > 0 && (figures?.images.length ?? 0) > 0;
}

/** Ids of the figures whose image an attempt in this mode sends: the only figures a note may explain. */
export function explainedFigureIds(figures: GuideFigureInput | null, mode: GuideAttempt): Set<string> {
  return new Set<string>(sendsImages(figures, mode) ? figures?.images.map(({ figureId }) => figureId) : []);
}

/**
 * The parts of one lesson request: today's text part, then the figure captions when there are figures,
 * then, on the first attempt only, each image after a short text naming its figure.
 */
export function buildGuideParts(section: SectionGuideRequest, figures: GuideFigureInput | null, mode: GuideAttempt): GuidePart[] {
  const parts: GuidePart[] = [{ text: [
    BEGINNER_PROMPT,
    ...(mode === "repair" ? [REPAIR_INSTRUCTION] : []),
    `Section title: ${section.title}`,
    `Section content begins:\n${section.content}\nSection content ends.`,
  ].join("\n\n") }];
  if (!figures?.figures.length) return parts;
  parts.push({ text: `Figures in this section:\n${figures.figures.map(({ figureId, label, caption }) => `[${figureId}] ${label}: ${caption}`).join("\n")}` });
  if (!sendsImages(figures, mode)) return parts;
  for (const image of figures.images) {
    parts.push({ text: `Image for [${image.figureId}]` }, { inlineData: { mimeType: image.mimeType, data: image.base64 } });
  }
  return parts;
}

/**
 * What follows a failed lesson attempt. Only the first attempt gets a second one: a repair for invalid output,
 * or a retry without images when the provider rejected an image-bearing request. Null means rethrow.
 */
export function nextGuideAttempt(error: unknown, attempt: GuideAttempt, imagesSent: boolean): "repair" | "no-images" | null {
  if (attempt !== "first") return null;
  if (error instanceof GeminiInvalidResponseError) return "repair";
  if (error instanceof GeminiProviderError && error.status === 400 && imagesSent) return "no-images";
  return null;
}
