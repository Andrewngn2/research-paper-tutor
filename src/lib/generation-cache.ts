import { z } from "zod";
import { SectionGuideSchema } from "./guides.ts";
import { QuestionSetSchema } from "./questions.ts";

export const GenerationKindSchema = z.enum(["guide", "questions"]);
export type GenerationKind = z.infer<typeof GenerationKindSchema>;

export const GenerationRequestSchema = z.object({
  paperId: z.string().regex(/^[a-f0-9]{64}$/),
  sectionId: z.string().min(1).max(120),
  requestId: z.string().uuid(),
  regenerate: z.boolean().default(false),
  recoveryToken: z.string().min(1).max(200_000).optional(),
}).strict();
export type GenerationRequest = z.infer<typeof GenerationRequestSchema>;

const artifactFields = {
  id: z.string().uuid(),
  sectionId: z.string().min(1).max(120),
  version: z.number().int().positive(),
  createdAt: z.string().datetime({ offset: true }),
  model: z.string().min(1).max(160),
  promptVersion: z.string().min(1).max(80),
  schemaVersion: z.string().min(1).max(80),
};

export const GuideArtifactSchema = z.object({ ...artifactFields, kind: z.literal("guide"), content: SectionGuideSchema }).strict();
export const QuestionArtifactSchema = z.object({ ...artifactFields, kind: z.literal("questions"), content: QuestionSetSchema }).strict();
export const GenerationArtifactSchema = z.discriminatedUnion("kind", [GuideArtifactSchema, QuestionArtifactSchema]);
export type GenerationArtifact = z.infer<typeof GenerationArtifactSchema>;
export type GuideArtifact = z.infer<typeof GuideArtifactSchema>;
export type QuestionArtifact = z.infer<typeof QuestionArtifactSchema>;
export type GeneratedContent = GenerationArtifact["content"];

export const GenerationResponseSchema = z.object({ artifact: GenerationArtifactSchema, reused: z.boolean() }).strict();
export const GenerationHistorySchema = z.object({ artifacts: z.array(GenerationArtifactSchema), nextBeforeVersion: z.number().int().positive().nullable() }).strict();
export type GenerationHistory = z.infer<typeof GenerationHistorySchema>;

/** Sections shorter than this get no lesson or questions: there is too little to teach (no AI call is made). */
export const MIN_TEACHABLE_SECTION_LENGTH = 80;

/**
 * Why a section gets no generated material of this kind, or null (T0103, F159). Lessons and questions share the length
 * rule. Questions also follow the unit's latest saved lesson: when that lesson found nothing to teach (front matter, a
 * title and author block), graded questions about it would teach nothing either. Asking for a new lesson stays allowed.
 */
export function unsuitableSectionReason(kind: GenerationKind, content: string, latestLesson: { suitable: boolean } | null): string | null {
  if (content.trim().length < MIN_TEACHABLE_SECTION_LENGTH) {
    return `This passage is too short for a useful ${kind === "guide" ? "lesson" : "checkpoint"}. Read the original text or choose a more substantive section; no AI allowance was used.`;
  }
  if (kind === "questions" && latestLesson?.suitable === false) {
    return "This section's lesson found nothing to practice, so it has no checkpoint. Read the original text or choose another section; no AI allowance was used.";
  }
  return null;
}

export class GenerationCacheError extends Error {
  readonly code: string;
  readonly status: number;
  readonly recoveryToken?: string;

  constructor(code: string, message: string, status = 503, recoveryToken?: string) {
    super(message);
    this.name = "GenerationCacheError";
    this.code = code;
    this.status = status;
    this.recoveryToken = recoveryToken;
  }
}

export type GenerationClaim =
  | { status: "ready"; artifact: GenerationArtifact }
  | { status: "claimed"; artifactId: string; leaseToken: string }
  | { status: "busy" | "interrupted" | "failed" | "mismatch" };

export type GenerationExecution = {
  claim: () => Promise<GenerationClaim>;
  generate: () => Promise<GeneratedContent>;
  complete: (artifactId: string, leaseToken: string, content: GeneratedContent) => Promise<GenerationArtifact>;
  fail: (artifactId: string, leaseToken: string) => Promise<void>;
  recovery: (artifactId: string, leaseToken: string, content: GeneratedContent) => string;
  pause?: (milliseconds: number) => Promise<void>;
};

/** Persistence retries reuse the validated output; they never repeat the provider call. */
export async function persistGeneratedContent(
  execution: Pick<GenerationExecution, "complete" | "recovery" | "pause">,
  artifactId: string,
  leaseToken: string,
  content: GeneratedContent,
): Promise<GenerationArtifact> {
  const pause = execution.pause ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await execution.complete(artifactId, leaseToken, content);
    } catch {
      if (attempt < 2) await pause(250 * (attempt + 1));
    }
  }
  throw new GenerationCacheError(
    "GENERATION_SAVE_FAILED",
    "Your result was generated, but saving failed. Retry saving to keep it without another AI request.",
    503,
    execution.recovery(artifactId, leaseToken, content),
  );
}

export async function runCachedGeneration(execution: GenerationExecution): Promise<z.infer<typeof GenerationResponseSchema>> {
  const claim = await execution.claim();
  if (claim.status === "ready") return { artifact: claim.artifact, reused: true };
  if (claim.status === "busy") throw new GenerationCacheError("GENERATION_IN_PROGRESS", "This section is already being generated. Try loading it again shortly.", 409);
  if (claim.status === "interrupted") throw new GenerationCacheError("GENERATION_INTERRUPTED", "The previous generation was interrupted. Retry saving if available, or explicitly generate a new version; another AI request may use additional tokens.", 409);
  if (claim.status === "failed") throw new GenerationCacheError("GENERATION_FAILED", "The previous generation failed. Start a new generation attempt to try again.", 409);
  if (claim.status !== "claimed") throw new GenerationCacheError("GENERATION_REQUEST_CONFLICT", "This request belongs to a different generation. Start a new request.", 409);

  let content: GeneratedContent;
  try {
    content = await execution.generate();
  } catch (error: unknown) {
    // Failure bookkeeping must not obscure the provider's safe, actionable error.
    await execution.fail(claim.artifactId, claim.leaseToken).catch(() => undefined);
    throw error;
  }
  const artifact = await persistGeneratedContent(execution, claim.artifactId, claim.leaseToken, content);
  return { artifact, reused: false };
}
