import type { SupabaseClient } from "@supabase/supabase-js";
import { WorkspaceError } from "./paper-workspaces-http.ts";
import { PAPER_PDF_BUCKET, PaperIdSchema } from "./paper-workspaces.ts";

/** Where a paper's original PDF is stored; scoped to the owning account and the paper. */
export function originalPdfPath(userId: string, paperId: string): string {
  return `${userId}/${paperId}/original.pdf`;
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
export async function deleteOwnedPaper(client: SupabaseClient, userId: string, paperId: string): Promise<void> {
  if (!PaperIdSchema.safeParse(paperId).success) throw notFound();

  const { data: rows, error: lookupError } = await client.from("paper_workspaces").select("id").eq("user_id", userId).eq("id", paperId).limit(1);
  if (lookupError) throw lookupError;
  if (!rows || rows.length === 0) throw notFound();

  const { error: storageError } = await client.storage.from(PAPER_PDF_BUCKET).remove([originalPdfPath(userId, paperId)]);
  if (storageError) {
    throw new WorkspaceError("PAPER_PDF_DELETE_FAILED", "The stored PDF could not be deleted, so the paper was kept. Try deleting it again.", 503);
  }

  const { error: attemptsError } = await client.from("question_attempts").delete().eq("owner_user_id", userId).eq("paper_id", paperId);
  if (attemptsError) throw attemptsError;

  const { error: workspaceError } = await client.from("paper_workspaces").delete().eq("user_id", userId).eq("id", paperId);
  if (workspaceError) throw workspaceError;
}
