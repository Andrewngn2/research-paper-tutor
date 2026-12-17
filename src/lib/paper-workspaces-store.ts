import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { asJson, getDb } from "./db";
import { FileExistsError, getFileStore, type FileStore } from "./file-store";
import { researchPaperFromPdf, type ResearchPaper } from "./research-paper";
import { SelectedSectionSchema, type SelectedSection } from "./questions";
import {
  CreatePaperWorkspaceSchema, MAX_ORIGINAL_PDF_BYTES, PaperIdSchema,
  PaperSummarySchema, PaperWorkspaceSchema, SaveWorkspaceProgressSchema,
  initialWorkspaceProgress, progressMatchesPaper, type PaperSummary, type PaperWorkspace, type WorkspaceProgress,
} from "./paper-workspaces";
import { keepServerChallengedGrades, courseFromListColumn, sameProgressIgnoringSummary, withCourseSummary } from "./course";
import { preserveServerChallenges } from "./synthesis-challenge";
import { WorkspaceError } from "./paper-workspaces-http";
import { originalPdfKey, originalPdfPath } from "./paper-deletion";
import {
  LEARNING_COLUMNS, RECORD_COLUMNS, WORKSPACE_COLUMNS, decodeLibraryCursor, encodeLibraryCursor, learningPaperFromRow,
  recordFromRow, recordRow, workspaceFromRow, type LearningPaper,
} from "./paper-workspace-rows";
import { resolveLearningSection } from "./section-outline";
import { lessonMembers, lessonVersionedId, type FigureSectionMember } from "./lesson-figures";
import { SynthesisRecheckSchema } from "./synthesis";
import { preserveClosedRecheck, summarizeRecheck } from "./synthesis-recheck";

/** The list reads only the two synthesis fields the re-check summary needs, not the whole progress JSON. */
const LIST_COLUMNS = `${RECORD_COLUMNS}, progress->'synthesis'->>'completedAt' as synthesis_completed_at, progress->'synthesis'->'recheck' as synthesis_recheck, progress->'courseSummary' as course_summary`;
const listRow = recordRow.extend({ synthesis_completed_at: z.string().nullable().optional(), synthesis_recheck: z.unknown().optional(), course_summary: z.unknown().optional() });

function listSummaryFromRow(value: unknown, now: Date) {
  const row = listRow.parse(value);
  const recheck = row.synthesis_recheck == null ? undefined : SynthesisRecheckSchema.safeParse(row.synthesis_recheck).data;
  const summary = summarizeRecheck(row.synthesis_completed_at, recheck, now);
  const course = courseFromListColumn(row.course_summary);
  return PaperSummarySchema.parse({ ...recordFromRow(row), ...(summary ? { recheck: summary } : {}), ...(course ? { course } : {}) });
}

export function assertPaperId(value: string): string {
  const result = PaperIdSchema.safeParse(value);
  if (!result.success) throw new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);
  return result.data;
}

/**
 * The library, most recently updated first (T0128), 20 per page with a keyset cursor over `(updated_at, id)`. The first
 * page also counts every saved paper, in parallel, so totals do not depend on how many pages the client has loaded.
 */
export async function listPaperWorkspaces(userId: string, cursor: string | null) {
  const after = cursor === null ? null : decodeLibraryCursor(cursor);
  if (cursor !== null && after === null) throw new WorkspaceError("INVALID_CURSOR", "Reload the paper library and try again.", 400);
  const db = getDb();
  // Keyset page: rows strictly after the cursor in (updated_at desc, id desc) order.
  const [{ data, error }, total] = await Promise.all([
    db.rows(
      `select ${LIST_COLUMNS} from public.paper_workspaces
       where user_id = $1 and ($2::timestamptz is null or updated_at < $2::timestamptz or (updated_at = $2::timestamptz and id < $3))
       order by updated_at desc, id desc limit 21`,
      [userId, after?.updatedAt ?? null, after?.id ?? null],
    ),
    after ? Promise.resolve(null) : db.rows("select count(*)::int as count from public.paper_workspaces where user_id = $1", [userId]),
  ]);
  if (error) throw error;
  if (total?.error) throw total.error;
  const now = new Date();
  const rows = data.map((row: unknown) => listSummaryFromRow(row, now));
  const papers = rows.slice(0, 20);
  const last = papers[papers.length - 1];
  return {
    userId, papers,
    nextCursor: rows.length > 20 && last ? encodeLibraryCursor({ updatedAt: last.updatedAt, id: last.id }) : null,
    ...(total ? { totalPapers: z.object({ count: z.number() }).parse(total.data[0]).count } : {}),
  };
}

async function loadOwnedRow(userId: string, paperId: string, columns: string): Promise<unknown> {
  assertPaperId(paperId);
  const { data, error } = await getDb().rows(`select ${columns} from public.paper_workspaces where user_id = $1 and id = $2`, [userId, paperId]);
  if (error) throw error;
  if (!data[0]) throw new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);
  return data[0];
}

/** The whole saved paper, extracted text included. Only the paper view needs the text (T0125). */
export async function loadOwnedPaper(userId: string, paperId: string): Promise<PaperWorkspace> {
  return workspaceFromRow(await loadOwnedRow(userId, paperId, WORKSPACE_COLUMNS));
}

/** The saved paper without its extracted text: sections, progress, metadata and revision. */
export async function loadOwnedLearningPaper(userId: string, paperId: string): Promise<LearningPaper> {
  return learningPaperFromRow(await loadOwnedRow(userId, paperId, LEARNING_COLUMNS));
}

/** Ownership, revision and PDF state only. */
export async function loadOwnedPaperRecord(userId: string, paperId: string): Promise<PaperSummary> {
  return recordFromRow(await loadOwnedRow(userId, paperId, RECORD_COLUMNS));
}

function resolveOwnedSection(paper: LearningPaper, sectionId: string): SelectedSection {
  // Merged outline sections are derived from the saved sections, so they need no stored copy.
  const section = resolveLearningSection(paper.sections, sectionId);
  if (!section) throw new WorkspaceError("SECTION_NOT_FOUND", "This section is not part of the saved paper.", 404);
  const parsed = SelectedSectionSchema.safeParse(section);
  if (!parsed.success) throw new WorkspaceError("INVALID_SECTION", "This section is empty or too long to generate learning material.", 400);
  return parsed.data;
}

export async function loadOwnedPaperSection(userId: string, paperId: string, sectionId: string): Promise<SelectedSection> {
  return resolveOwnedSection(await loadOwnedLearningPaper(userId, paperId), sectionId);
}

/** A section with what its lesson needs to find figures: the arXiv HTML version id, if any, and the saved sections it spans. */
export async function loadOwnedPaperForLesson(userId: string, paperId: string, sectionId: string): Promise<{ section: SelectedSection; versionedId: string | null; members: FigureSectionMember[] }> {
  const paper = await loadOwnedLearningPaper(userId, paperId);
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
  const { data, error } = await getDb().rows(
    `insert into public.paper_workspaces (user_id, id, filename, extracted_text, sections, paper_metadata, parser_version, progress)
     values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8::jsonb)
     on conflict (user_id, id) do nothing
     returning ${WORKSPACE_COLUMNS}`,
    [userId, id, filename, text, asJson(sections), asJson(metadata), imported ? "arxiv-v1" : "sections-v1", asJson(initialWorkspaceProgress(sections))],
  );
  if (error) throw error;
  const inserted = data[0];
  return { paper: inserted ? workspaceFromRow(inserted) : await loadOwnedPaper(userId, id), duplicate: inserted === undefined };
}

export async function saveWorkspaceProgress(userId: string, paperId: string, input: unknown) {
  const parsed = SaveWorkspaceProgressSchema.safeParse(input);
  if (!parsed.success) throw new WorkspaceError("INVALID_PROGRESS", "The reading progress could not be saved. Keep this tab open and retry.", 400);
  const paper = await loadOwnedLearningPaper(userId, paperId);
  const { expectedRevision } = parsed.data;
  // A finished or dismissed re-check (T0036) survives any save, so each paper gets at most one.
  const synthesis = preserveClosedRecheck(paper.progress.synthesis, parsed.data.progress.synthesis);
  const progress = synthesis === parsed.data.progress.synthesis ? parsed.data.progress : { ...parsed.data.progress, synthesis };
  if (!progressMatchesPaper(progress, paper.sections)) throw new WorkspaceError("INVALID_PROGRESS", "The progress references a section outside this paper.", 400);
  const references = Object.entries(progress.sections).flatMap(([sectionId, section]) => [
    ...(section.guideId ? [{ id: section.guideId, sectionId, kind: "guide" }] : []),
    ...(section.questionSetId ? [{ id: section.questionSetId, sectionId, kind: "questions" }] : []),
  ]);
  // Owner-filtered, bounded batches keep each query small when a paper has many saved sections.
  for (let offset = 0; offset < references.length; offset += 100) {
    const batch = references.slice(offset, offset + 100);
    const { data: artifacts, error: artifactError } = await getDb().rows(
      "select id, section_id, kind from public.paper_generation_versions where user_id = $1 and paper_id = $2 and status = 'ready' and id = any ($3::uuid[])",
      [userId, paperId, batch.map(({ id }) => id)],
    );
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
    const { data, error } = await getDb().rows(
      `update public.paper_workspaces set progress = $5::jsonb, revision = $3 + 1, updated_at = now()
       where user_id = $1 and id = $2 and revision = $3 and updated_at = $4::timestamptz
       returning revision, updated_at`,
      [userId, paperId, expectedRevision, current.updatedAt, asJson(withCourseSummary(paper.sections, merged))],
    );
    if (error) throw error;
    if (data[0]) {
      const saved = z.object({ revision: z.number().int().nonnegative(), updated_at: z.string().datetime({ offset: true }) }).parse(data[0]);
      return { revision: saved.revision, updatedAt: saved.updated_at };
    }
    current = await loadOwnedLearningPaper(userId, paperId);
  }
  throw conflict();
}

/** The incoming progress with the server-owned parts of the stored progress kept: synthesis grade challenges, and checkpoint re-grades the challenge route wrote (F128). */
function withServerOwnedProgress(stored: WorkspaceProgress, incoming: WorkspaceProgress): WorkspaceProgress {
  const withRegrades = keepServerChallengedGrades(stored, incoming);
  if (!withRegrades.synthesis) return withRegrades;
  return { ...withRegrades, synthesis: preserveServerChallenges(stored.synthesis, withRegrades.synthesis) };
}

/** Reads a request body, refusing it as soon as it passes `maxBytes` (before buffering the rest). */
async function readBodyWithLimit(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new WorkspaceError("INVALID_PDF", "Choose an original PDF no larger than 20 MiB.", 400);
  if (!request.body) throw new WorkspaceError("INVALID_PDF", "Choose the original PDF and retry.", 400);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new WorkspaceError("INVALID_PDF", "Choose an original PDF no larger than 20 MiB.", 400);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * Saves a paper's original PDF from the request body (the browser sends the file itself). Never overwrites a saved
 * original: a retried upload whose first response was lost just marks the paper again.
 */
export async function saveOriginalPdf(userId: string, paperId: string, request: Request, files: FileStore = getFileStore()) {
  await loadOwnedPaperRecord(userId, paperId);
  const pdf = await readBodyWithLimit(request, MAX_ORIGINAL_PDF_BYTES);
  if (pdf.byteLength === 0) throw new WorkspaceError("INVALID_PDF", "The uploaded PDF has an invalid size or type.", 400);
  if (new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") {
    throw new WorkspaceError("INVALID_PDF", "The uploaded file is not a PDF. Choose the original PDF and retry.", 400);
  }
  try {
    await files.put(originalPdfKey(userId, paperId), pdf, { maxBytes: MAX_ORIGINAL_PDF_BYTES });
  } catch (error) {
    if (!(error instanceof FileExistsError)) throw error;
  }
  const { error } = await getDb().execute(
    "update public.paper_workspaces set pdf_path = $3 where user_id = $1 and id = $2",
    [userId, paperId, originalPdfPath(userId, paperId)],
  );
  if (error) throw error;
  return { hasPdf: true };
}

/** The saved original PDF's bytes. */
export async function readOriginalPdf(userId: string, paperId: string, files: FileStore = getFileStore()): Promise<Uint8Array> {
  const paper = await loadOwnedPaperRecord(userId, paperId);
  const missing = () => new WorkspaceError("PDF_NOT_SAVED", "The original PDF was not saved. Choose it again to view its pages.", 404);
  if (!paper.hasPdf) throw missing();
  const pdf = await files.get(originalPdfKey(userId, paperId));
  if (!pdf) throw missing();
  return pdf;
}
