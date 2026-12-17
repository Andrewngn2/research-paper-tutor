import type { Db } from "./db.ts";
import type { FileStore } from "./file-store.ts";
import { WorkspaceError } from "./paper-workspaces-http.ts";
import { PAPER_PDF_BUCKET, PaperIdSchema } from "./paper-workspaces.ts";

/** Where a paper's original PDF is stored, recorded in `paper_workspaces.pdf_path`; scoped to the account and the paper. */
export function originalPdfPath(userId: string, paperId: string): string {
  return `${userId}/${paperId}/original.pdf`;
}

/** The original PDF's key in the file store. */
export function originalPdfKey(userId: string, paperId: string): string {
  return `${PAPER_PDF_BUCKET}/${originalPdfPath(userId, paperId)}`;
}

const notFound = () => new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);

/**
 * Permanently deletes one of the account's saved papers (T0079). Every query is filtered by the verified account ID.
 *
 * Order matters so a failure can always be retried and a paper is never reported deleted while its data remains:
 * 1. the stored original PDF (also an unfinished upload, so the row's `pdf_path` is not trusted to be complete);
 * 2. the paper's saved attempts (`question_attempts` has no foreign key to the paper);
 * 3. the workspace row, which cascades to its generation versions, folder placement and content flags.
 */
export async function deleteOwnedPaper(db: Db, files: FileStore, userId: string, paperId: string): Promise<void> {
  if (!PaperIdSchema.safeParse(paperId).success) throw notFound();

  const { data: rows, error: lookupError } = await db.rows("select id from public.paper_workspaces where user_id = $1 and id = $2", [userId, paperId]);
  if (lookupError) throw lookupError;
  if (rows.length === 0) throw notFound();

  try {
    await files.remove([originalPdfKey(userId, paperId)]);
  } catch {
    throw new WorkspaceError("PAPER_PDF_DELETE_FAILED", "The stored PDF could not be deleted, so the paper was kept. Try deleting it again.", 503);
  }

  const { error: attemptsError } = await db.execute("delete from public.question_attempts where owner_user_id = $1 and paper_id = $2", [userId, paperId]);
  if (attemptsError) throw attemptsError;

  const { error: workspaceError } = await db.execute("delete from public.paper_workspaces where user_id = $1 and id = $2", [userId, paperId]);
  if (workspaceError) throw workspaceError;
}
