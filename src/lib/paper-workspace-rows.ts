/**
 * Column lists and row parsers for `paper_workspaces` reads (T0125). Each read selects only what its callers use:
 * the extracted text (up to a million characters, and repeated in `sections`) is read only where it is shown.
 */
import { z } from "zod";
import { withPlainSectionTitles, withoutImagePlaceholders, withoutTrailingCellLines } from "./paper-display.ts";
import { PaperIdSchema, PaperSummarySchema, PaperWorkspaceSchema, type PaperSummary, type PaperWorkspace } from "./paper-workspaces.ts";

/** Ownership, revision and PDF state: enough for the PDF routes. */
export const RECORD_COLUMNS = "id,filename,pdf_path,created_at,updated_at,revision";
/** Everything a learning feature needs (sections, progress, metadata), without the extracted text. */
export const LEARNING_COLUMNS = `${RECORD_COLUMNS},sections,progress,paper_metadata`;
/** The whole saved paper, for the paper view and a new upload's response. */
export const WORKSPACE_COLUMNS = `${RECORD_COLUMNS},extracted_text,sections,progress,paper_metadata`;

/** A saved paper without its extracted text. */
export type LearningPaper = Omit<PaperWorkspace, "text">;
const LearningPaperSchema = PaperWorkspaceSchema.omit({ text: true });

export const recordRow = z.object({
  id: z.string(), filename: z.string(), pdf_path: z.string().nullable(),
  created_at: z.string(), updated_at: z.string(), revision: z.number(),
});
const learningRow = recordRow.extend({ sections: z.unknown(), progress: z.unknown(), paper_metadata: z.unknown() });
const workspaceRow = learningRow.extend({ extracted_text: z.string() });

export function recordFromRow(value: unknown): PaperSummary {
  const row = recordRow.parse(value);
  return PaperSummarySchema.parse({ id: row.id, filename: row.filename, hasPdf: row.pdf_path !== null, createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision });
}

// Older imports stored LaTeX in section titles; show them as plain symbols (F106). Ids are unchanged. Older arXiv
// imports also kept "Refer to caption" image placeholders as text; drop those lines everywhere the paper is used (F141).
function displaySections<T extends { sections: PaperWorkspace["sections"] }>(paper: T): T {
  return { ...paper, sections: withoutTrailingCellLines(withoutImagePlaceholders(withPlainSectionTitles(paper.sections))) };
}

export function learningPaperFromRow(value: unknown): LearningPaper {
  const row = learningRow.parse(value);
  return displaySections(LearningPaperSchema.parse({ ...recordFromRow(row), sections: row.sections, progress: row.progress, metadata: row.paper_metadata ?? undefined }));
}

export function workspaceFromRow(value: unknown): PaperWorkspace {
  const row = workspaceRow.parse(value);
  return displaySections(PaperWorkspaceSchema.parse({ ...recordFromRow(row), text: row.extracted_text, sections: row.sections, progress: row.progress, metadata: row.paper_metadata ?? undefined }));
}

/** Where the next library page starts: the last listed paper's update time (as stored, full precision) and id (T0128). */
export type LibraryCursor = { updatedAt: string; id: string };
const LibraryCursorSchema = z.tuple([z.string().datetime({ offset: true }), PaperIdSchema]);

export function encodeLibraryCursor(cursor: LibraryCursor): string {
  return Buffer.from(JSON.stringify([cursor.updatedAt, cursor.id]), "utf8").toString("base64url");
}

/** The cursor, or null for anything else, including the id-only cursors used before T0128. */
export function decodeLibraryCursor(value: string): LibraryCursor | null {
  try {
    const parsed = LibraryCursorSchema.safeParse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    return parsed.success ? { updatedAt: parsed.data[0], id: parsed.data[1] } : null;
  } catch {
    return null;
  }
}

/** The PostgREST `or` filter for papers after the cursor when listing newest first: older, or as old with a smaller id. */
export function libraryAfterFilter(cursor: LibraryCursor): string {
  return `updated_at.lt."${cursor.updatedAt}",and(updated_at.eq."${cursor.updatedAt}",id.lt.${cursor.id})`;
}
