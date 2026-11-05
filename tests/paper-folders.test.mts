import assert from "node:assert/strict";
import test from "node:test";
import { buildFolderTree, CreateFolderSchema, folderDepth, subtreeHeight, UpdateFolderSchema, wouldCreateCycle, type PaperFolder } from "../src/lib/paper-folders.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const folder = (n: number, parent: number | null, name: string): PaperFolder => ({ id: id(n), parentId: parent === null ? null : id(parent), name, createdAt: "2026-11-05T12:00:00.000Z" });
const paper = (c: string) => c.repeat(64);

const folders = [folder(1, null, "Thesis"), folder(2, 1, "Related work"), folder(3, 2, "Transformers"), folder(4, null, "Archive"), folder(5, 1, "10 Methods"), folder(6, 1, "9 Methods")];

test("builds a sorted tree and files papers, with unknown folders falling back to unfiled", () => {
  const tree = buildFolderTree(folders, [
    { paperId: paper("a"), folderId: id(3) },
    { paperId: paper("b"), folderId: id(1) },
    { paperId: paper("c"), folderId: id(99) },
  ], [paper("a"), paper("b"), paper("c"), paper("d")]);
  assert.deepEqual(tree.roots.map((node) => node.folder.name), ["Archive", "Thesis"]);
  const thesis = tree.roots[1];
  assert.deepEqual(thesis.children.map((node) => node.folder.name), ["9 Methods", "10 Methods", "Related work"], "numeric-aware sort");
  assert.deepEqual(thesis.paperIds, [paper("b")]);
  assert.deepEqual(thesis.children[2].children[0].paperIds, [paper("a")]);
  assert.deepEqual(tree.unfiledPaperIds, [paper("c"), paper("d")]);
});

test("detects moves that would put a folder inside itself or a descendant", () => {
  assert.equal(wouldCreateCycle(folders, id(1), id(3)), true);
  assert.equal(wouldCreateCycle(folders, id(1), id(1)), true);
  assert.equal(wouldCreateCycle(folders, id(3), id(4)), false);
  assert.equal(wouldCreateCycle(folders, id(3), null), false);
});

test("measures depth and subtree height for the nesting limit", () => {
  assert.equal(folderDepth(folders, null), 0);
  assert.equal(folderDepth(folders, id(3)), 3);
  assert.equal(subtreeHeight(folders, id(1)), 3);
  assert.equal(subtreeHeight(folders, id(4)), 1);
});

test("validates folder names and updates", () => {
  assert.equal(CreateFolderSchema.parse({ name: "  Reading list  ", parentId: null }).name, "Reading list");
  assert.equal(CreateFolderSchema.safeParse({ name: "   ", parentId: null }).success, false);
  assert.equal(CreateFolderSchema.safeParse({ name: "x".repeat(81), parentId: null }).success, false);
  assert.equal(UpdateFolderSchema.safeParse({}).success, false);
  assert.equal(UpdateFolderSchema.safeParse({ parentId: null }).success, true);
});
