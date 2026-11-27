import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { GenerationCacheError, GenerationKindSchema, type GenerationKind } from "./generation-cache.ts";
import { SectionGuideSchema } from "./guides.ts";
import { QuestionSetSchema, type SelectedSection } from "./questions.ts";

// Bump the relevant version whenever its prompt, validation, or generation settings change.
export const GENERATION_VERSIONS = {
  guide: { promptVersion: "guide-4-unit-flow", schemaVersion: "guide-4-unit-flow", temperature: 0.2, maxOutputTokens: 8000 },
  questions: { promptVersion: "questions-2-research", schemaVersion: "questions-2-research", temperature: 0.35, maxOutputTokens: 4200, focusSelection: "random-lens-1" },
} as const;

export function generationFingerprint(kind: GenerationKind, section: SelectedSection, model: string): string {
  return createHash("sha256").update(JSON.stringify({
    kind,
    model,
    configuration: GENERATION_VERSIONS[kind],
    section: { id: section.id, title: section.title, order: section.order, content: section.content },
  })).digest("hex");
}

export const GenerationRecoverySchema = z.object({
  userId: z.string().uuid(),
  paperId: z.string().regex(/^[a-f0-9]{64}$/),
  sectionId: z.string().min(1).max(120),
  requestId: z.string().uuid(),
  kind: GenerationKindSchema,
  artifactId: z.string().uuid(),
  leaseToken: z.string().uuid(),
  content: z.union([SectionGuideSchema, QuestionSetSchema]),
  issuedAt: z.number().int().positive(),
}).strict();
export type GenerationRecovery = z.infer<typeof GenerationRecoverySchema>;
const RECOVERY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function recoveryKey(secret: string): Buffer {
  if (!secret.trim()) throw new GenerationCacheError("GENERATION_STORAGE_UNAVAILABLE", "Saved learning materials are temporarily unavailable.");
  return createHmac("sha256", secret).update("research-paper-tutor:generation-recovery:v1").digest();
}

export function signGenerationRecovery(value: GenerationRecovery, secret: string): string {
  const payload = Buffer.from(JSON.stringify(GenerationRecoverySchema.parse(value))).toString("base64url");
  const signature = createHmac("sha256", recoveryKey(secret)).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function readGenerationRecovery(token: string, secret: string, now = Date.now()): GenerationRecovery {
  try {
    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1] || token.length > 200_000) throw new Error("Invalid token");
    const expected = createHmac("sha256", recoveryKey(secret)).update(parts[0]).digest();
    const actual = Buffer.from(parts[1], "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("Invalid signature");
    const decoded: unknown = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const recovery = GenerationRecoverySchema.parse(decoded);
    if (recovery.issuedAt > now + 60_000 || now - recovery.issuedAt > RECOVERY_MAX_AGE_MS) throw new Error("Expired token");
    const validContent = recovery.kind === "guide" ? SectionGuideSchema.safeParse(recovery.content) : QuestionSetSchema.safeParse(recovery.content);
    if (!validContent.success || recovery.content.sourceSection.id !== recovery.sectionId) throw new Error("Invalid content");
    return recovery;
  } catch {
    throw new GenerationCacheError("GENERATION_RECOVERY_INVALID", "This saved-result recovery is invalid or expired. Load saved versions before choosing whether to generate again.", 400);
  }
}
