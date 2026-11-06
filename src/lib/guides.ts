import { z } from "zod";
import { BeginnerLessonSchema } from "./beginner-lesson.ts";

import { SelectedSectionSchema, type SelectedSection } from "./questions.ts";

const GuideItemSchema = z.object({
  text: z.string().trim().min(8).max(360),
  sourceEvidence: z.string().trim().min(12).max(320),
}).strict();

const GuideDraftSchema = z.object({
  objective: GuideItemSchema,
  prerequisiteConcepts: z.array(GuideItemSchema).max(5),
  keyIdeas: z.array(GuideItemSchema).min(2).max(6),
  terminology: z.array(z.object({
    term: z.string().trim().min(2).max(100),
    meaning: z.string().trim().min(8).max(260),
    sourceEvidence: z.string().trim().min(12).max(320),
  }).strict()).max(6),
  readingPrompts: z.array(GuideItemSchema).min(2).max(5),
}).strict();

export const SectionGuideSchema = GuideDraftSchema.extend({
  keyIdeas: z.array(GuideItemSchema).max(6),
  readingPrompts: z.array(GuideItemSchema).max(5),
  beginner: BeginnerLessonSchema.optional(),
  sourceSection: z.object({ id: z.string().min(1), title: z.string().min(1), order: z.number().int().positive() }).strict(),
}).strict().refine((guide) => Boolean(guide.beginner) || (guide.keyIdeas.length >= 2 && guide.readingPrompts.length >= 2), "Legacy guides require key ideas and reading prompts.");

export const SectionGuideRequestSchema = SelectedSectionSchema;
export type SectionGuide = z.infer<typeof SectionGuideSchema>;
export type SectionGuideRequest = SelectedSection;

export const GEMINI_GUIDE_OUTPUT_SCHEMA = {
  type: "OBJECT",
  properties: {
    objective: { type: "OBJECT", properties: { text: { type: "STRING" }, sourceEvidence: { type: "STRING" } }, required: ["text", "sourceEvidence"], propertyOrdering: ["text", "sourceEvidence"] },
    prerequisiteConcepts: { type: "ARRAY", items: { type: "OBJECT", properties: { text: { type: "STRING" }, sourceEvidence: { type: "STRING" } }, required: ["text", "sourceEvidence"], propertyOrdering: ["text", "sourceEvidence"] } },
    keyIdeas: { type: "ARRAY", items: { type: "OBJECT", properties: { text: { type: "STRING" }, sourceEvidence: { type: "STRING" } }, required: ["text", "sourceEvidence"], propertyOrdering: ["text", "sourceEvidence"] } },
    terminology: { type: "ARRAY", items: { type: "OBJECT", properties: { term: { type: "STRING" }, meaning: { type: "STRING" }, sourceEvidence: { type: "STRING" } }, required: ["term", "meaning", "sourceEvidence"], propertyOrdering: ["term", "meaning", "sourceEvidence"] } },
    readingPrompts: { type: "ARRAY", items: { type: "OBJECT", properties: { text: { type: "STRING" }, sourceEvidence: { type: "STRING" } }, required: ["text", "sourceEvidence"], propertyOrdering: ["text", "sourceEvidence"] } },
  },
  required: ["objective", "prerequisiteConcepts", "keyIdeas", "terminology", "readingPrompts"],
  propertyOrdering: ["objective", "prerequisiteConcepts", "keyIdeas", "terminology", "readingPrompts"],
} as const;

export class InvalidSectionGuideError extends Error {
  constructor() {
    super("The generated section guide did not match the required structure or source evidence.");
    this.name = "InvalidSectionGuideError";
  }
}

function normalizeEvidence(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/\u00ad/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}

export function parseSectionGuide(text: string, section: SectionGuideRequest): SectionGuide {
  let candidate: unknown;
  try {
    candidate = JSON.parse(text);
  } catch {
    throw new InvalidSectionGuideError();
  }

  const parsed = GuideDraftSchema.safeParse(candidate);
  if (!parsed.success) throw new InvalidSectionGuideError();

  const lineWrappedHyphensJoined = section.content.replace(
    /([\p{L}\p{N}])[-\u2010-\u2011]\s*\n\s*(?=[\p{L}\p{N}])/gu,
    "$1",
  );
  const sources = [normalizeEvidence(section.content), normalizeEvidence(lineWrappedHyphensJoined)];
  const allItems = [parsed.data.objective, ...parsed.data.prerequisiteConcepts, ...parsed.data.keyIdeas, ...parsed.data.terminology.map(({ term, meaning, sourceEvidence }) => ({ text: `${term} ${meaning}`, sourceEvidence })), ...parsed.data.readingPrompts];
  if (allItems.some(({ sourceEvidence }) => {
    const normalizedEvidence = normalizeEvidence(sourceEvidence);
    return normalizedEvidence.replace(/\s/gu, "").length < 8 || !sources.some((source) => source.includes(normalizedEvidence));
  })) {
    throw new InvalidSectionGuideError();
  }

  return { ...parsed.data, sourceSection: { id: section.id, title: section.title, order: section.order } };
}
