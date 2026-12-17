import "server-only";
import { z } from "zod";
import { getDb } from "./db";
import { WorkspaceError } from "./paper-workspaces-http";
import { assertPaperId } from "./paper-workspaces-store";
import {
  CreateFolderSchema, FolderIdSchema, MAX_FOLDER_DEPTH, MAX_FOLDERS, PaperFolderSchema, PlacePaperSchema, UpdateFolderSchema,
  folderDepth, subtreeHeight, wouldCreateCycle, type FolderLibrary, type PaperFolder,
} from "./paper-folders";

const FOLDER_COLUMNS = "id, parent_id, name, created_at";
const folderRow = z.object({ id: z.string(), parent_id: z.string().nullable(), name: z.string(), created_at: z.string() });
const placementRow = z.object({ paper_id: z.string(), folder_id: z.string() });

function folderFromRow(value: unknown): PaperFolder {
  const row = folderRow.parse(value);
  return PaperFolderSchema.parse({ id: row.id, parentId: row.parent_id, name: row.name, createdAt: row.created_at });
}

function invalid(message: string): WorkspaceError {
  return new WorkspaceError("INVALID_FOLDER", message, 400);
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw invalid(result.error.issues[0]?.message ?? "This folder change could not be read.");
  return result.data;
}

function assertFolderId(value: string): string {
  if (!FolderIdSchema.safeParse(value).success) throw new WorkspaceError("FOLDER_NOT_FOUND", "This folder could not be found.", 404);
  return value;
}

async function ownedFolders(userId: string): Promise<PaperFolder[]> {
  const { data, error } = await getDb().rows(`select ${FOLDER_COLUMNS} from public.paper_folders where user_id = $1 limit $2`, [userId, MAX_FOLDERS + 1]);
  if (error) throw error;
  return data.map(folderFromRow);
}

export async function listFolderLibrary(userId: string): Promise<FolderLibrary> {
  const [folders, placements] = await Promise.all([
    ownedFolders(userId),
    getDb().rows("select paper_id, folder_id from public.paper_folder_items where user_id = $1", [userId]).then(({ data, error }) => {
      if (error) throw error;
      return data.map((value) => { const row = placementRow.parse(value); return { paperId: row.paper_id, folderId: row.folder_id }; });
    }),
  ]);
  return { folders: folders.slice(0, MAX_FOLDERS), placements };
}

export async function createFolder(userId: string, input: unknown): Promise<PaperFolder> {
  const { name, parentId } = parse(CreateFolderSchema, input);
  const folders = await ownedFolders(userId);
  if (folders.length >= MAX_FOLDERS) throw new WorkspaceError("FOLDER_LIMIT", `You can have up to ${MAX_FOLDERS} folders.`, 409);
  if (parentId !== null) {
    if (!folders.some(({ id }) => id === parentId)) throw new WorkspaceError("FOLDER_NOT_FOUND", "The parent folder could not be found.", 404);
    if (folderDepth(folders, parentId) + 1 > MAX_FOLDER_DEPTH) throw invalid(`Folders can nest up to ${MAX_FOLDER_DEPTH} levels deep.`);
  }
  const { data, error } = await getDb().rows(
    `insert into public.paper_folders (user_id, parent_id, name) values ($1, $2::uuid, $3) returning ${FOLDER_COLUMNS}`,
    [userId, parentId, name],
  );
  if (error) throw error;
  return folderFromRow(data[0]);
}

export async function updateFolder(userId: string, folderId: string, input: unknown): Promise<PaperFolder> {
  assertFolderId(folderId);
  const change = parse(UpdateFolderSchema, input);
  const folders = await ownedFolders(userId);
  if (!folders.some(({ id }) => id === folderId)) throw new WorkspaceError("FOLDER_NOT_FOUND", "This folder could not be found.", 404);
  if (change.parentId !== undefined && change.parentId !== null) {
    if (!folders.some(({ id }) => id === change.parentId)) throw new WorkspaceError("FOLDER_NOT_FOUND", "The destination folder could not be found.", 404);
    if (wouldCreateCycle(folders, folderId, change.parentId)) throw invalid("A folder can't move inside itself.");
    if (folderDepth(folders, change.parentId) + subtreeHeight(folders, folderId) > MAX_FOLDER_DEPTH) throw invalid(`Folders can nest up to ${MAX_FOLDER_DEPTH} levels deep.`);
  }
  // Only the fields the change names are written; $4/$5 say whether name and parent were given.
  const { data, error } = await getDb().rows(
    `update public.paper_folders set
       name = case when $4 then $3 else name end,
       parent_id = case when $6 then $5::uuid else parent_id end,
       updated_at = now()
     where user_id = $1 and id = $2::uuid returning ${FOLDER_COLUMNS}`,
    [userId, folderId, change.name ?? null, change.name !== undefined, change.parentId ?? null, change.parentId !== undefined],
  );
  if (error) throw error;
  if (!data[0]) throw new WorkspaceError("FOLDER_NOT_FOUND", "This folder could not be found.", 404);
  return folderFromRow(data[0]);
}

/** Deletes the folder and its subfolders. Papers inside are never deleted; they become unfiled. */
export async function deleteFolder(userId: string, folderId: string): Promise<void> {
  assertFolderId(folderId);
  const { error } = await getDb().execute("delete from public.paper_folders where user_id = $1 and id = $2::uuid", [userId, folderId]);
  if (error) throw error;
}

export async function placePaper(userId: string, input: unknown): Promise<{ paperId: string; folderId: string | null }> {
  const { paperId, folderId } = parse(PlacePaperSchema, input);
  assertPaperId(paperId);
  const db = getDb();
  const owned = await db.rows("select id from public.paper_workspaces where user_id = $1 and id = $2", [userId, paperId]);
  if (owned.error) throw owned.error;
  if (!owned.data[0]) throw new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);
  if (folderId === null) {
    const { error } = await db.execute("delete from public.paper_folder_items where user_id = $1 and paper_id = $2", [userId, paperId]);
    if (error) throw error;
    return { paperId, folderId };
  }
  const folder = await db.rows("select id from public.paper_folders where user_id = $1 and id = $2::uuid", [userId, folderId]);
  if (folder.error) throw folder.error;
  if (!folder.data[0]) throw new WorkspaceError("FOLDER_NOT_FOUND", "This folder could not be found.", 404);
  const { error } = await db.execute(
    `insert into public.paper_folder_items (user_id, paper_id, folder_id) values ($1, $2, $3::uuid)
     on conflict (user_id, paper_id) do update set folder_id = excluded.folder_id`,
    [userId, paperId, folderId],
  );
  if (error) throw error;
  return { paperId, folderId };
}

/** Known folder errors pass through; anything else (including a missing migration) is a sanitized 503. */
export function folderErrorResponse(error: unknown): Response {
  if (error instanceof WorkspaceError) return Response.json({ code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "private, no-store" } });
  return Response.json({ code: "FOLDERS_UNAVAILABLE", error: "Folders are temporarily unavailable. Your papers are unaffected." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
}
