import "server-only";
import { z } from "zod";
import { createSupabaseAdminClient } from "./supabase-admin";
import { WorkspaceError } from "./paper-workspaces-http";
import { assertPaperId } from "./paper-workspaces-store";
import {
  CreateFolderSchema, FolderIdSchema, MAX_FOLDER_DEPTH, MAX_FOLDERS, PaperFolderSchema, PlacePaperSchema, UpdateFolderSchema,
  folderDepth, subtreeHeight, wouldCreateCycle, type FolderLibrary, type PaperFolder,
} from "./paper-folders";

const FOLDER_COLUMNS = "id,parent_id,name,created_at";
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
  const { data, error } = await createSupabaseAdminClient().from("paper_folders").select(FOLDER_COLUMNS).eq("user_id", userId).limit(MAX_FOLDERS + 1);
  if (error) throw error;
  return (data ?? []).map(folderFromRow);
}

export async function listFolderLibrary(userId: string): Promise<FolderLibrary> {
  const client = createSupabaseAdminClient();
  const [folders, placements] = await Promise.all([
    ownedFolders(userId),
    client.from("paper_folder_items").select("paper_id,folder_id").eq("user_id", userId).then(({ data, error }) => {
      if (error) throw error;
      return (data ?? []).map((value) => { const row = placementRow.parse(value); return { paperId: row.paper_id, folderId: row.folder_id }; });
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
  const { data, error } = await createSupabaseAdminClient().from("paper_folders").insert({ user_id: userId, parent_id: parentId, name }).select(FOLDER_COLUMNS).single();
  if (error) throw error;
  return folderFromRow(data);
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
  const update: { name?: string; parent_id?: string | null; updated_at: string } = { updated_at: new Date().toISOString() };
  if (change.name !== undefined) update.name = change.name;
  if (change.parentId !== undefined) update.parent_id = change.parentId;
  const { data, error } = await createSupabaseAdminClient().from("paper_folders").update(update).eq("user_id", userId).eq("id", folderId).select(FOLDER_COLUMNS).maybeSingle();
  if (error) throw error;
  if (!data) throw new WorkspaceError("FOLDER_NOT_FOUND", "This folder could not be found.", 404);
  return folderFromRow(data);
}

/** Deletes the folder and its subfolders. Papers inside are never deleted; they become unfiled. */
export async function deleteFolder(userId: string, folderId: string): Promise<void> {
  assertFolderId(folderId);
  const { error } = await createSupabaseAdminClient().from("paper_folders").delete().eq("user_id", userId).eq("id", folderId);
  if (error) throw error;
}

export async function placePaper(userId: string, input: unknown): Promise<{ paperId: string; folderId: string | null }> {
  const { paperId, folderId } = parse(PlacePaperSchema, input);
  assertPaperId(paperId);
  const client = createSupabaseAdminClient();
  const { data: owned, error: paperError } = await client.from("paper_workspaces").select("id").eq("user_id", userId).eq("id", paperId).maybeSingle();
  if (paperError) throw paperError;
  if (!owned) throw new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);
  if (folderId === null) {
    const { error } = await client.from("paper_folder_items").delete().eq("user_id", userId).eq("paper_id", paperId);
    if (error) throw error;
    return { paperId, folderId };
  }
  const { data: folder, error: folderError } = await client.from("paper_folders").select("id").eq("user_id", userId).eq("id", folderId).maybeSingle();
  if (folderError) throw folderError;
  if (!folder) throw new WorkspaceError("FOLDER_NOT_FOUND", "This folder could not be found.", 404);
  const { error } = await client.from("paper_folder_items").upsert({ user_id: userId, paper_id: paperId, folder_id: folderId }, { onConflict: "user_id,paper_id" });
  if (error) throw error;
  return { paperId, folderId };
}

/** Known folder errors pass through; anything else (including a missing migration) is a sanitized 503. */
export function folderErrorResponse(error: unknown): Response {
  if (error instanceof WorkspaceError) return Response.json({ code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "private, no-store" } });
  return Response.json({ code: "FOLDERS_UNAVAILABLE", error: "Folders are temporarily unavailable. Your papers are unaffected." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
}
