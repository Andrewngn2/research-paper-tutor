import { z } from "zod";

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
  sourceSection: z.object({ id: z.string().min(1), title: z.string().min(1), order: z.number().int().positive() }).strict(),
}).strict();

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
  return text.toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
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

  const source = normalizeEvidence(section.content);
  const allItems = [parsed.data.objective, ...parsed.data.prerequisiteConcepts, ...parsed.data.keyIdeas, ...parsed.data.terminology.map(({ term, meaning, sourceEvidence }) => ({ text: `${term} ${meaning}`, sourceEvidence })), ...parsed.data.readingPrompts];
  if (allItems.some(({ sourceEvidence }) => !source.includes(normalizeEvidence(sourceEvidence)))) {
    throw new InvalidSectionGuideError();
  }

  return { ...parsed.data, sourceSection: { id: section.id, title: section.title, order: section.order } };
}
