import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createSupabaseAdminClient } from "./supabase-admin";
import { researchPaperFromPdf, type ResearchPaper } from "./research-paper";
import { SelectedSectionSchema, type SelectedSection } from "./questions";
import {
  CreatePaperWorkspaceSchema, MAX_ORIGINAL_PDF_BYTES, PAPER_PDF_BUCKET, PaperIdSchema,
  PaperSummarySchema, PaperWorkspaceSchema, SaveWorkspaceProgressSchema,
  initialWorkspaceProgress, progressMatchesPaper, type PaperWorkspace, type WorkspaceProgress,
} from "./paper-workspaces";
import { keepServerChallengedGrades, courseFromListColumn, sameProgressIgnoringSummary, withCourseSummary } from "./course";
import { preserveServerChallenges } from "./synthesis-challenge";
import { WorkspaceError } from "./paper-workspaces-http";
import { originalPdfPath as pdfPath } from "./paper-deletion";
import { withPlainSectionTitles, withoutImagePlaceholders, withoutTrailingCellLines } from "./paper-display";
import { resolveLearningSection } from "./section-outline";
import { lessonMembers, lessonVersionedId, type FigureSectionMember } from "./lesson-figures";
import { SynthesisRecheckSchema } from "./synthesis";
import { preserveClosedRecheck, summarizeRecheck } from "./synthesis-recheck";

const SUMMARY_COLUMNS = "id,filename,pdf_path,created_at,updated_at,revision";
const WORKSPACE_COLUMNS = `${SUMMARY_COLUMNS},extracted_text,sections,progress,paper_metadata`;
const summaryRow = z.object({
  id: PaperIdSchema, filename: z.string(), pdf_path: z.string().nullable(),
  created_at: z.string(), updated_at: z.string(), revision: z.number(),
});
/** The list reads only the two synthesis fields the re-check summary needs, not the whole progress JSON. */
const LIST_COLUMNS = `${SUMMARY_COLUMNS},synthesis_completed_at:progress->synthesis->>completedAt,synthesis_recheck:progress->synthesis->recheck,course_summary:progress->courseSummary`;
const listRow = summaryRow.extend({ synthesis_completed_at: z.string().nullable().optional(), synthesis_recheck: z.unknown().optional(), course_summary: z.unknown().optional() });
const workspaceRow = summaryRow.extend({ extracted_text: z.string(), sections: z.unknown(), progress: z.unknown(), paper_metadata: z.unknown() });

function summaryFromRow(value: unknown) {
  const row = summaryRow.parse(value);
  return PaperSummarySchema.parse({ id: row.id, filename: row.filename, hasPdf: row.pdf_path !== null, createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision });
}

function listSummaryFromRow(value: unknown, now: Date) {
  const row = listRow.parse(value);
  const recheck = row.synthesis_recheck == null ? undefined : SynthesisRecheckSchema.safeParse(row.synthesis_recheck).data;
  const summary = summarizeRecheck(row.synthesis_completed_at, recheck, now);
  const course = courseFromListColumn(row.course_summary);
  return PaperSummarySchema.parse({ ...summaryFromRow(row), ...(summary ? { recheck: summary } : {}), ...(course ? { course } : {}) });
}

function workspaceFromRow(value: unknown): PaperWorkspace {
  const row = workspaceRow.parse(value);
  const workspace = PaperWorkspaceSchema.parse({ ...summaryFromRow(row), text: row.extracted_text, sections: row.sections, progress: row.progress, metadata: row.paper_metadata ?? undefined });
  // Older imports stored LaTeX in section titles; show them as plain symbols (F106). Ids are unchanged. Older arXiv
  // imports also kept "Refer to caption" image placeholders as text; drop those lines everywhere the paper is used (F141).
  return { ...workspace, sections: withoutTrailingCellLines(withoutImagePlaceholders(withPlainSectionTitles(workspace.sections))) };
}

export function assertPaperId(value: string): string {
  const result = PaperIdSchema.safeParse(value);
  if (!result.success) throw new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);
  return result.data;
}

export async function listPaperWorkspaces(userId: string, cursor: string | null) {
  if (cursor !== null && !PaperIdSchema.safeParse(cursor).success) throw new WorkspaceError("INVALID_CURSOR", "Reload the paper library and try again.", 400);
  let query = createSupabaseAdminClient().from("paper_workspaces").select(LIST_COLUMNS).eq("user_id", userId).order("id").limit(21);
  if (cursor) query = query.gt("id", cursor);
  const { data, error } = await query;
  if (error) throw error;
  const now = new Date();
  const rows = (data ?? []).map((row: unknown) => listSummaryFromRow(row, now));
  const papers = rows.slice(0, 20);
  return { userId, papers, nextCursor: rows.length > 20 ? papers[papers.length - 1].id : null };
}

export async function loadOwnedPaper(userId: string, paperId: string): Promise<PaperWorkspace> {
  assertPaperId(paperId);
  const { data, error } = await createSupabaseAdminClient().from("paper_workspaces").select(WORKSPACE_COLUMNS).eq("user_id", userId).eq("id", paperId).maybeSingle();
  if (error) throw error;
  if (!data) throw new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);
  return workspaceFromRow(data);
}

function resolveOwnedSection(paper: PaperWorkspace, sectionId: string): SelectedSection {
  // Merged outline sections are derived from the saved sections, so they need no stored copy.
  const section = resolveLearningSection(paper.sections, sectionId);
  if (!section) throw new WorkspaceError("SECTION_NOT_FOUND", "This section is not part of the saved paper.", 404);
  const parsed = SelectedSectionSchema.safeParse(section);
  if (!parsed.success) throw new WorkspaceError("INVALID_SECTION", "This section is empty or too long to generate learning material.", 400);
  return parsed.data;
}

export async function loadOwnedPaperSection(userId: string, paperId: string, sectionId: string): Promise<SelectedSection> {
  return resolveOwnedSection(await loadOwnedPaper(userId, paperId), sectionId);
}

/** A section with what its lesson needs to find figures: the arXiv HTML version id, if any, and the saved sections it spans. */
export async function loadOwnedPaperForLesson(userId: string, paperId: string, sectionId: string): Promise<{ section: SelectedSection; versionedId: string | null; members: FigureSectionMember[] }> {
  const paper = await loadOwnedPaper(userId, paperId);
  const section = resolveOwnedSection(paper, sectionId);
  return { section, versionedId: lessonVersionedId(paper.metadata), members: lessonMembers(paper.sections, sectionId) };
}

export async function createPaperWorkspace(userId: string, input: unknown, imported?: ResearchPaper) {
  const parsed = CreatePaperWorkspaceSchema.safeParse(input);
  if (!parsed.success) throw new WorkspaceError("INVALID_PAPER", "Choose a readable paper with a filename and no more than one million extracted characters.", 400);
  const { filename, text } = parsed.data;
  const identity = imported ? `arxiv:${imported.metadata.arxivId}${imported.metadata.version}\n${text}` : text;
  const id = createHash("sha256").update(identity, "utf8").digest("hex");
  const normalized = imported ?? researchPaperFromPdf(filename, text);
  const { sections, metadata } = normalized;
  const candidate = PaperWorkspaceSchema.safeParse({ id, filename, text, sections, metadata, hasPdf: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), revision: 0, progress: initialWorkspaceProgress(sections) });
  if (!candidate.success) throw new WorkspaceError("INVALID_PAPER", "The extracted paper could not be saved. Choose a shorter paper.", 400);
  // INSERT DO NOTHING makes simultaneous uploads converge without resetting saved progress.
  const { data, error } = await createSupabaseAdminClient().from("paper_workspaces").upsert({
    user_id: userId, id, filename, extracted_text: text, sections, paper_metadata: metadata,
    parser_version: imported ? "arxiv-v1" : "sections-v1", progress: initialWorkspaceProgress(sections),
  }, { onConflict: "user_id,id", ignoreDuplicates: true }).select(WORKSPACE_COLUMNS).maybeSingle();
  if (error) throw error;
  return { paper: data ? workspaceFromRow(data) : await loadOwnedPaper(userId, id), duplicate: data === null };
}

export async function saveWorkspaceProgress(userId: string, paperId: string, input: unknown) {
  const parsed = SaveWorkspaceProgressSchema.safeParse(input);
  if (!parsed.success) throw new WorkspaceError("INVALID_PROGRESS", "The reading progress could not be saved. Keep this tab open and retry.", 400);
  const paper = await loadOwnedPaper(userId, paperId);
  const { expectedRevision } = parsed.data;
  // A finished or dismissed re-check (T0036) survives any save, so each paper gets at most one.
  const synthesis = preserveClosedRecheck(paper.progress.synthesis, parsed.data.progress.synthesis);
  const progress = synthesis === parsed.data.progress.synthesis ? parsed.data.progress : { ...parsed.data.progress, synthesis };
  if (!progressMatchesPaper(progress, paper.sections)) throw new WorkspaceError("INVALID_PROGRESS", "The progress references a section outside this paper.", 400);
  const references = Object.entries(progress.sections).flatMap(([sectionId, section]) => [
    ...(section.guideId ? [{ id: section.guideId, sectionId, kind: "guide" }] : []),
    ...(section.questionSetId ? [{ id: section.questionSetId, sectionId, kind: "questions" }] : []),
  ]);
  // Owner-filtered, bounded batches avoid both foreign artifact references and
  // excessively long PostgREST URLs when a paper has many saved sections.
  for (let offset = 0; offset < references.length; offset += 100) {
    const batch = references.slice(offset, offset + 100);
    const { data: artifacts, error: artifactError } = await createSupabaseAdminClient().from("paper_generation_versions")
      .select("id,section_id,kind").eq("user_id", userId).eq("paper_id", paperId).eq("status", "ready").in("id", batch.map(({ id }) => id));
    if (artifactError) throw artifactError;
    const rows = z.array(z.object({ id: z.string().uuid(), section_id: z.string(), kind: z.enum(["guide", "questions"]) })).parse(artifacts);
    if (batch.some((reference) => !rows.some((row) => row.id === reference.id && row.section_id === reference.sectionId && row.kind === reference.kind))) {
      throw new WorkspaceError("INVALID_PROGRESS", "The selected learning material does not belong to this paper section.", 400);
    }
  }
  const conflict = () => new WorkspaceError("WORKSPACE_CONFLICT", "This paper was updated in another tab or device. Reload its saved work before saving again; your draft remains in this tab.", 409);
  // T0033: grade challenges are server-owned, so the stored ones are kept whatever the client sent. The challenge
  // route changes progress without bumping the revision but always moves `updated_at`, so the update also compares
  // `updated_at` and retries with a fresh merge when only a challenge write came in between.
  let current = paper;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const merged = withServerOwnedProgress(current.progress, progress);
    if (current.revision !== expectedRevision) {
      if (sameProgressIgnoringSummary(current.progress, merged)) return { revision: current.revision, updatedAt: current.updatedAt };
      throw conflict();
    }
    const { data, error } = await createSupabaseAdminClient().from("paper_workspaces")
      .update({ progress: withCourseSummary(paper.sections, merged), revision: expectedRevision + 1, updated_at: new Date().toISOString() })
      .eq("user_id", userId).eq("id", paperId).eq("revision", expectedRevision).eq("updated_at", current.updatedAt)
      .select("revision,updated_at").maybeSingle();
    if (error) throw error;
    if (data) {
      const saved = z.object({ revision: z.number().int().nonnegative(), updated_at: z.string().datetime({ offset: true }) }).parse(data);
      return { revision: saved.revision, updatedAt: saved.updated_at };
    }
    current = await loadOwnedPaper(userId, paperId);
  }
  throw conflict();
}

/** The incoming progress with the server-owned parts of the stored progress kept: synthesis grade challenges, and checkpoint re-grades the challenge route wrote (F128). */
function withServerOwnedProgress(stored: WorkspaceProgress, incoming: WorkspaceProgress): WorkspaceProgress {
  const withRegrades = keepServerChallengedGrades(stored, incoming);
  if (!withRegrades.synthesis) return withRegrades;
  return { ...withRegrades, synthesis: preserveServerChallenges(stored.synthesis, withRegrades.synthesis) };
}

export async function prepareOriginalPdfUpload(userId: string, paperId: string, input: unknown) {
  await loadOwnedPaper(userId, paperId);
  const parsed = z.object({ filename: z.string().min(1).max(255), size: z.number().int().positive().max(MAX_ORIGINAL_PDF_BYTES) }).strict().safeParse(input);
  if (!parsed.success) throw new WorkspaceError("INVALID_PDF", "Choose an original PDF no larger than 20 MiB.", 400);
  const path = pdfPath(userId, paperId);
  // Never overwrite a previously saved original; a lost upload response can be finalized again.
  const { data, error } = await createSupabaseAdminClient().storage.from(PAPER_PDF_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (error) throw error;
  return { path: data.path, token: data.token, signedUrl: data.signedUrl };
}

export async function completeOriginalPdfUpload(userId: string, paperId: string, input: unknown) {
  await loadOwnedPaper(userId, paperId);
  const path = pdfPath(userId, paperId);
  const parsed = z.object({ path: z.literal(path) }).strict().safeParse(input);
  if (!parsed.success) throw new WorkspaceError("INVALID_PDF", "This PDF upload does not belong to the saved paper.", 400);
  const storage = createSupabaseAdminClient().storage.from(PAPER_PDF_BUCKET);
  const { data: metadata, error: infoError } = await storage.info(path);
  if (infoError) throw infoError;
  if (typeof metadata.size !== "number" || metadata.size <= 0 || metadata.size > MAX_ORIGINAL_PDF_BYTES || metadata.contentType !== "application/pdf") {
    await storage.remove([path]);
    throw new WorkspaceError("INVALID_PDF", "The uploaded PDF has an invalid size or type.", 400);
  }
  const { data: pdf, error: downloadError } = await storage.download(path);
  if (downloadError) throw downloadError;
  if (await pdf.slice(0, 5).text() !== "%PDF-") {
    await storage.remove([path]);
    throw new WorkspaceError("INVALID_PDF", "The uploaded file is not a PDF. Choose the original PDF and retry.", 400);
  }
  const { error } = await createSupabaseAdminClient().from("paper_workspaces").update({ pdf_path: path }).eq("user_id", userId).eq("id", paperId);
  if (error) throw error;
  return { hasPdf: true };
}

export async function originalPdfDownloadUrl(userId: string, paperId: string): Promise<string> {
  const paper = await loadOwnedPaper(userId, paperId);
  if (!paper.hasPdf) throw new WorkspaceError("PDF_NOT_SAVED", "The original PDF was not saved. Choose it again to view its pages.", 404);
  const { data, error } = await createSupabaseAdminClient().storage.from(PAPER_PDF_BUCKET).createSignedUrl(pdfPath(userId, paperId), 60);
  if (error) throw error;
  return data.signedUrl;
}
