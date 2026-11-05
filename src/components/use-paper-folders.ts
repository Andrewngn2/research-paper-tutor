"use client";

import { useCallback, useEffect, useState } from "react";
import { FolderLibrarySchema, PaperFolderSchema, type FolderLibrary, type FolderPlacement, type PaperFolder } from "../lib/paper-folders";
import { readApiResponse } from "./use-paper-workspace";

type Status = "loading" | "ready" | "unavailable";

async function send(path: string, method: string, body?: unknown): Promise<unknown> {
  return readApiResponse(await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

/**
 * The account's folder tree and paper placements. Renames, moves, deletes, and filing apply immediately and roll back
 * with a message if the server refuses; creating waits for the server so the new folder has its real id.
 */
export function usePaperFolders() {
  const [folders, setFolders] = useState<PaperFolder[]>([]);
  const [placements, setPlacements] = useState<FolderPlacement[]>([]);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);

  const fetchLibrary = useCallback(() => send("/api/folders", "GET").then((raw) => FolderLibrarySchema.parse(raw)), []);
  const applyLibrary = useCallback((library: FolderLibrary) => {
    setFolders(library.folders);
    setPlacements(library.placements);
    setStatus("ready");
    setError(null);
  }, []);
  const failLibrary = useCallback((reason: unknown) => {
    setStatus("unavailable");
    setError(reason instanceof Error ? reason.message : "Folders are temporarily unavailable.");
  }, []);

  // Initial load relies on status starting as "loading", so state changes only after the request settles.
  useEffect(() => {
    let active = true;
    fetchLibrary().then((library) => { if (active) applyLibrary(library); }, (reason: unknown) => { if (active) failLibrary(reason); });
    return () => { active = false; };
  }, [fetchLibrary, applyLibrary, failLibrary]);

  async function load() {
    setStatus("loading");
    try { applyLibrary(await fetchLibrary()); } catch (reason: unknown) { failLibrary(reason); }
  }

  /** Applies a local change now and restores the previous state if the request fails. */
  async function optimistic(apply: () => void, restore: { folders: PaperFolder[]; placements: FolderPlacement[] }, request: () => Promise<unknown>) {
    apply();
    setError(null);
    try { await request(); return true; }
    catch (reason: unknown) {
      setFolders(restore.folders);
      setPlacements(restore.placements);
      setError(reason instanceof Error ? reason.message : "That folder change couldn't be saved.");
      return false;
    }
  }

  async function create(name: string, parentId: string | null) {
    setError(null);
    try {
      const folder = PaperFolderSchema.parse(await send("/api/folders", "POST", { name, parentId }));
      setFolders((current) => [...current, folder]);
      return folder;
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "The folder couldn't be created.");
      return null;
    }
  }

  function rename(folderId: string, name: string) {
    const snapshot = { folders, placements };
    return optimistic(() => setFolders((current) => current.map((folder) => folder.id === folderId ? { ...folder, name } : folder)), snapshot,
      () => send(`/api/folders/${encodeURIComponent(folderId)}`, "PATCH", { name }));
  }

  function move(folderId: string, parentId: string | null) {
    const snapshot = { folders, placements };
    return optimistic(() => setFolders((current) => current.map((folder) => folder.id === folderId ? { ...folder, parentId } : folder)), snapshot,
      () => send(`/api/folders/${encodeURIComponent(folderId)}`, "PATCH", { parentId }));
  }

  function remove(folderId: string) {
    const snapshot = { folders, placements };
    const doomed = new Set([folderId]);
    for (let grew = true; grew;) {
      grew = false;
      for (const folder of folders) if (folder.parentId && doomed.has(folder.parentId) && !doomed.has(folder.id)) { doomed.add(folder.id); grew = true; }
    }
    return optimistic(() => {
      setFolders((current) => current.filter((folder) => !doomed.has(folder.id)));
      setPlacements((current) => current.filter((placement) => !doomed.has(placement.folderId)));
    }, snapshot, () => send(`/api/folders/${encodeURIComponent(folderId)}`, "DELETE"));
  }

  function place(paperId: string, folderId: string | null) {
    const snapshot = { folders, placements };
    return optimistic(() => setPlacements((current) => [
      ...current.filter((placement) => placement.paperId !== paperId),
      ...(folderId ? [{ paperId, folderId }] : []),
    ]), snapshot, () => send("/api/folders/placements", "PUT", { paperId, folderId }));
  }

  return { folders, placements, status, error, clearError: () => setError(null), reload: load, create, rename, move, remove, place };
}
