import { z } from "zod";
import { PaperIdSchema } from "./paper-workspaces.ts";

/** Limits keep the tree readable and every server walk bounded. */
export const MAX_FOLDERS = 200;
export const MAX_FOLDER_DEPTH = 8;

export const FolderIdSchema = z.string().uuid();
export const FolderNameSchema = z.string().trim().min(1, "Give the folder a name.").max(80, "Folder names can be up to 80 characters.");

export const PaperFolderSchema = z.object({
  id: FolderIdSchema,
  parentId: FolderIdSchema.nullable(),
  name: z.string().min(1).max(80),
  createdAt: z.string().datetime({ offset: true }),
}).strict();

export const FolderPlacementSchema = z.object({ paperId: PaperIdSchema, folderId: FolderIdSchema }).strict();

export const FolderLibrarySchema = z.object({
  folders: z.array(PaperFolderSchema).max(MAX_FOLDERS),
  placements: z.array(FolderPlacementSchema),
}).strict();

export const CreateFolderSchema = z.object({ name: FolderNameSchema, parentId: FolderIdSchema.nullable() }).strict();
export const UpdateFolderSchema = z.object({ name: FolderNameSchema.optional(), parentId: FolderIdSchema.nullable().optional() }).strict()
  .refine((value) => value.name !== undefined || value.parentId !== undefined, "Nothing to change.");
export const PlacePaperSchema = z.object({ paperId: PaperIdSchema, folderId: FolderIdSchema.nullable() }).strict();

export type PaperFolder = z.infer<typeof PaperFolderSchema>;
export type FolderPlacement = z.infer<typeof FolderPlacementSchema>;
export type FolderLibrary = z.infer<typeof FolderLibrarySchema>;

export type FolderNode = { folder: PaperFolder; children: FolderNode[]; paperIds: string[] };
export type FolderTree = { roots: FolderNode[]; unfiledPaperIds: string[] };

const byName = (a: PaperFolder, b: PaperFolder) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });

/**
 * Arranges folders into a sorted tree and places each known paper in its folder. A placement pointing at a missing
 * folder (or a folder whose parent is missing) falls back to the root, so nothing becomes unreachable.
 */
export function buildFolderTree(folders: PaperFolder[], placements: FolderPlacement[], paperIds: string[]): FolderTree {
  const nodes = new Map<string, FolderNode>(folders.map((folder) => [folder.id, { folder, children: [], paperIds: [] }]));
  const roots: FolderNode[] = [];
  for (const folder of [...folders].sort(byName)) {
    const node = nodes.get(folder.id)!;
    const parent = folder.parentId ? nodes.get(folder.parentId) : undefined;
    if (parent && !wouldCreateCycle(folders, folder.id, folder.parentId)) parent.children.push(node);
    else roots.push(node);
  }
  const placed = new Map(placements.map(({ paperId, folderId }) => [paperId, folderId]));
  const unfiledPaperIds: string[] = [];
  for (const paperId of paperIds) {
    const node = nodes.get(placed.get(paperId) ?? "");
    if (node) node.paperIds.push(paperId);
    else unfiledPaperIds.push(paperId);
  }
  return { roots, unfiledPaperIds };
}

/** True when giving `folderId` the parent `parentId` would put the folder inside itself or its own descendant. */
export function wouldCreateCycle(folders: PaperFolder[], folderId: string, parentId: string | null): boolean {
  const parents = new Map(folders.map((folder) => [folder.id, folder.parentId]));
  let current = parentId;
  for (let steps = 0; current !== null && steps <= folders.length; steps += 1) {
    if (current === folderId) return true;
    current = parents.get(current) ?? null;
  }
  return false;
}

/** Number of folders from the root down to and including `folderId`; 0 for the root itself. */
export function folderDepth(folders: PaperFolder[], folderId: string | null): number {
  const parents = new Map(folders.map((folder) => [folder.id, folder.parentId]));
  let depth = 0;
  for (let current = folderId; current !== null && depth <= folders.length; current = parents.get(current) ?? null) depth += 1;
  return depth;
}

/** Deepest level of the subtree rooted at `folderId`, counting the folder itself as 1. */
export function subtreeHeight(folders: PaperFolder[], folderId: string): number {
  const children = folders.filter((folder) => folder.parentId === folderId);
  return 1 + (children.length ? Math.max(...children.map((child) => subtreeHeight(folders, child.id))) : 0);
}
