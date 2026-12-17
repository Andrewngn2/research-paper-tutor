"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  PaperWorkspaceSchema, PaperSummarySchema, emptyWorkspaceProgress,
  type PaperWorkspace, type PaperSummary, type WorkspaceProgress, type SectionProgress,
} from "../lib/paper-workspaces";
import { generationRecoveryPrefix, readWorkspaceRecovery, workspaceRecoveryKey } from "../lib/workspace-recovery";
import { readArxivStream, type ArxivProgress } from "../lib/arxiv-stream";
import { SAVE_DELAY_MS, browserTimers, createRecoveryScheduler, updateSectionIn, type RecoveryScheduler } from "../lib/workspace-updates";

/** `totalPapers` comes with the first page only (T0128). */
const LibrarySchema = z.object({ userId: z.string().uuid(), papers: z.array(PaperSummarySchema), nextCursor: z.string().nullable(), totalPapers: z.number().int().nonnegative().optional() });
const SavedProgressSchema = z.object({ revision: z.number().int().nonnegative(), updatedAt: z.string() });
type SaveStatus = "idle" | "saving" | "saved" | "failed" | "conflict";

/** A local install has no sign-in (T0140), so a refused request is reported as an error rather than sent to a login page. */
export function requireSignedInResponse(response: Response): void {
  if (response.status === 401) throw new Error("The app refused this request. Reload the page and try again.");
}

export async function readApiResponse(response: Response): Promise<unknown> {
  requireSignedInResponse(response);
  const value: unknown = await response.json();
  if (!response.ok) {
    throw new Error(typeof value === "object" && value !== null && "error" in value && typeof value.error === "string"
      ? value.error : "Your saved workspace could not be loaded. Try again.");
  }
  return value;
}

export function usePaperWorkspace() {
  const [userId, setUserId] = useState<string | null>(null);
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalPapers, setTotalPapers] = useState<number | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [paper, setPaper] = useState<PaperWorkspace | null>(null);
  const [progress, setProgress] = useState<WorkspaceProgress>(emptyWorkspaceProgress);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [recoveryWarning, setRecoveryWarning] = useState<string | null>(null);
  const active = useRef<{ userId: string; paper: PaperWorkspace; progress: WorkspaceProgress; revision: number; saved: string; conflict: boolean } | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);

  const keepRecovery = useCallback(() => {
    const current = active.current;
    if (!current) return;
    try {
      localStorage.setItem(workspaceRecoveryKey(current.userId, current.paper.id), JSON.stringify({
        userId: current.userId, paperId: current.paper.id, baseRevision: current.revision, progress: current.progress,
      }));
      setRecoveryWarning(null);
    } catch {
      setRecoveryWarning("This browser cannot keep an offline recovery copy. Keep this page open until your work says Saved.");
    }
  }, []);
  // T0100: edits write the recovery copy once per save window instead of on every keystroke. Made on first use, outside render.
  const recoveryScheduler = useRef<RecoveryScheduler | null>(null);
  const recovery = useCallback(() => (recoveryScheduler.current ??= createRecoveryScheduler(keepRecovery, SAVE_DELAY_MS, browserTimers)), [keepRecovery]);

  // Initial load relies on libraryLoading starting as true, so it sets state only after the request.
  const loadLibrary = useCallback((cursor?: string): Promise<string | null> => (
    fetch(`/api/papers${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" })
      .then(readApiResponse)
      .then((raw) => {
        const result = LibrarySchema.parse(raw);
        setUserId(result.userId);
        setPapers((current) => cursor ? [...current, ...result.papers.filter((item) => !current.some(({ id }) => id === item.id))] : result.papers);
        setNextCursor(result.nextCursor);
        if (result.totalPapers !== undefined) setTotalPapers(result.totalPapers);
        setLibraryError(null);
        return result.userId;
      })
      .catch((error: unknown) => {
        setLibraryError(error instanceof Error ? error.message : "Your paper library could not be loaded.");
        return null;
      })
      .finally(() => setLibraryLoading(false))
  ), []);
  const refreshLibrary = useCallback(async (cursor?: string) => {
    setLibraryLoading(true);
    return loadLibrary(cursor);
  }, [loadLibrary]);

  useEffect(() => { void loadLibrary(); }, [loadLibrary]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (saving.current) {
      if (!await saving.current) return false;
    }
    const current = active.current;
    if (!current) return true;
    if (current.conflict) return false;
    const snapshot = JSON.stringify(current.progress);
    // Nothing new to send: an update that changed nothing still marked the paper "saving", so settle it.
    if (snapshot === current.saved) {
      if (mounted.current) setSaveStatus("saved");
      return true;
    }
    setSaveStatus("saving");
    recovery().flush();
    const operation = (async () => {
      try {
        const response = await fetch(`/api/papers/${current.paper.id}/progress`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedRevision: current.revision, progress: current.progress }),
        });
        if (response.status === 409) {
          current.conflict = true;
          setSaveStatus("conflict");
          setSaveError("This paper changed in another tab or device. Your local draft is retained. Choose which version to keep.");
          return false;
        }
        const result = SavedProgressSchema.parse(await readApiResponse(response));
        current.revision = result.revision;
        current.saved = snapshot;
        if (active.current === current) {
          const clean = JSON.stringify(current.progress) === snapshot;
          // A waiting write is now either unneeded (clean) or replaced by this one with the new base revision.
          recovery().cancel();
          if (clean) {
            try { localStorage.removeItem(workspaceRecoveryKey(current.userId, current.paper.id)); } catch { /* Remote save succeeded. */ }
          } else {
            keepRecovery();
          }
          if (mounted.current) {
            setSaveStatus(clean ? "saved" : "saving");
            setSaveError(null);
          }
        }
        return true;
      } catch (error) {
        if (active.current === current && mounted.current) {
          setSaveStatus("failed");
          setSaveError(error instanceof Error ? error.message : "Your work could not be saved. Retry saving without generating again.");
        }
        return false;
      } finally {
        saving.current = null;
      }
    })();
    saving.current = operation;
    return operation;
  }, [keepRecovery, recovery]);

  /** With `paperId`, the update is dropped unless that paper is still the open one. An update that returns the same progress is skipped. */
  const updateProgress = useCallback((update: (current: WorkspaceProgress) => WorkspaceProgress, paperId?: string) => {
    const current = active.current;
    if (!current || (paperId !== undefined && current.paper.id !== paperId)) return;
    const next = update(current.progress);
    if (next === current.progress) return;
    current.progress = next;
    setProgress(next);
    recovery().schedule();
    if (!current.conflict) setSaveStatus("saving");
  }, [recovery]);

  /** With `paperId`, the update is dropped unless that paper is still the open one (section ids repeat across papers). */
  const updateSection = useCallback((sectionId: string, update: (section: SectionProgress) => SectionProgress, paperId?: string) => {
    if (paperId !== undefined && active.current?.paper.id !== paperId) return;
    updateProgress((current) => updateSectionIn(current, sectionId, update));
  }, [updateProgress]);

  useEffect(() => {
    const timeout = setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [progress, flush]);

  useEffect(() => {
    mounted.current = true;
    function warn(event: BeforeUnloadEvent) {
      const current = active.current;
      if (current && JSON.stringify(current.progress) !== current.saved) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    function saveOnHide() {
      if (document.visibilityState !== "hidden") return;
      recovery().flush();
      void flush();
    }
    // `pagehide` also covers a reload or close where `visibilitychange` doesn't fire first; neither blocks the bfcache.
    function keepOnPageHide() { recovery().flush(); }
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", saveOnHide);
    window.addEventListener("pagehide", keepOnPageHide);
    return () => {
      mounted.current = false;
      recovery().flush();
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", saveOnHide);
      window.removeEventListener("pagehide", keepOnPageHide);
    };
  }, [flush, recovery]);

  const installPaper = useCallback((loaded: PaperWorkspace, owner: string, recover = true) => {
    let recovered: ReturnType<typeof readWorkspaceRecovery> = null;
    if (recover) {
      try { recovered = readWorkspaceRecovery(localStorage.getItem(workspaceRecoveryKey(owner, loaded.id)), owner, loaded.id, loaded.revision); } catch { /* Browser storage may be disabled. */ }
    }
    const next = recovered?.progress ?? loaded.progress;
    recovery().flush();
    active.current = { userId: owner, paper: loaded, progress: next, revision: loaded.revision, saved: JSON.stringify(loaded.progress), conflict: recovered?.conflict ?? false };
    setPaper(loaded);
    setProgress(next);
    setSaveStatus(recovered?.conflict ? "conflict" : recovered ? "saving" : "saved");
    setSaveError(recovered?.conflict ? "This browser has an unsaved draft based on an older version. Choose which version to keep." : null);
    if (!recover) {
      try { localStorage.removeItem(workspaceRecoveryKey(owner, loaded.id)); } catch { /* Remote copy is still available. */ }
    }
  }, [recovery]);

  const openPaper = useCallback(async (paperId: string): Promise<PaperWorkspace> => {
    if (!await flush()) throw new Error("Resolve the save problem before switching papers. Your draft has been retained.");
    const owner = userId ?? await refreshLibrary();
    if (!owner) throw new Error("Load your account library before opening a paper.");
    const result = z.object({ paper: PaperWorkspaceSchema }).parse(await readApiResponse(await fetch(`/api/papers/${paperId}`, { cache: "no-store" })));
    installPaper(result.paper, owner);
    return result.paper;
  }, [flush, userId, refreshLibrary, installPaper]);

  const savePaper = useCallback(async (filename: string, text: string) => {
    if (!await flush()) throw new Error("Resolve the save problem before adding a paper. Your draft has been retained.");
    const owner = userId ?? await refreshLibrary();
    if (!owner) throw new Error("Load your account library before saving this paper.");
    const result = z.object({ paper: PaperWorkspaceSchema, duplicate: z.boolean() }).parse(await readApiResponse(await fetch("/api/papers", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename, text }),
    })));
    installPaper(result.paper, owner);
    void refreshLibrary();
    return result;
  }, [flush, userId, refreshLibrary, installPaper]);

  const importArxiv = useCallback(async (url: string, signal: AbortSignal, onProgress: (stage: ArxivProgress) => void) => {
    if (!await flush()) throw new Error("Resolve the save problem before importing a paper.");
    const owner = userId ?? await refreshLibrary();
    if (!owner) throw new Error("Load your account library before importing a paper.");
    const response = await fetch("/api/arxiv", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }), signal });
    requireSignedInResponse(response);
    if (!response.ok) { await readApiResponse(response); throw new Error("The paper could not be imported."); }
    const saved = await readArxivStream(response, onProgress);
    signal.throwIfAborted();
    if (!await flush()) throw new Error("The paper was imported, but your current draft needs saving before opening it. It is available in your library.");
    installPaper(saved.paper, owner);
    void refreshLibrary();
    return saved;
  }, [flush, userId, refreshLibrary, installPaper]);

  const resolveConflict = useCallback(async (keepLocal: boolean) => {
    const current = active.current;
    if (!current) return;
    const result = z.object({ paper: PaperWorkspaceSchema }).parse(await readApiResponse(await fetch(`/api/papers/${current.paper.id}`, { cache: "no-store" })));
    if (active.current !== current) return;
    if (keepLocal) {
      current.revision = result.paper.revision;
      current.saved = JSON.stringify(result.paper.progress);
      current.conflict = false;
      keepRecovery();
      await flush();
    } else {
      installPaper(result.paper, current.userId, false);
    }
  }, [flush, installPaper, keepRecovery]);

  const clearPaper = useCallback(async () => {
    if (!await flush()) return false;
    recovery().flush();
    active.current = null;
    setPaper(null);
    setProgress(emptyWorkspaceProgress());
    setSaveStatus("idle");
    return true;
  }, [flush, recovery]);

  /**
   * T0079: permanently deletes a saved paper. Unsaved progress for that paper is discarded rather than flushed, and its
   * offline recovery copies (progress and interrupted generations) are removed so they cannot reappear. A 404 means an
   * earlier attempt already deleted it (its response may have been lost), so it is treated as deleted. Throws with the
   * server's message when nothing was deleted.
   */
  const deletePaper = useCallback(async (paperId: string) => {
    if (saving.current) await saving.current;
    const response = await fetch(`/api/papers/${encodeURIComponent(paperId)}`, { method: "DELETE" });
    if (response.status !== 404) await readApiResponse(response);
    const current = active.current;
    if (current?.paper.id === paperId) {
      recovery().cancel();
      active.current = null;
      setPaper(null);
      setProgress(emptyWorkspaceProgress());
      setSaveStatus("idle");
      setSaveError(null);
    }
    const owner = current?.userId ?? userId;
    if (owner) {
      try {
        localStorage.removeItem(workspaceRecoveryKey(owner, paperId));
        const prefix = generationRecoveryPrefix(owner, paperId);
        const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
        for (const key of keys) if (key?.startsWith(prefix)) localStorage.removeItem(key);
      } catch { /* Browser storage may be disabled. */ }
    }
    setPapers((list) => list.filter(({ id }) => id !== paperId));
    setTotalPapers((count) => count === null ? null : Math.max(0, count - 1));
  }, [userId, recovery]);

  const markPdfSaved = useCallback(() => {
    const current = active.current;
    if (!current) return;
    current.paper = { ...current.paper, hasPdf: true };
    setPaper(current.paper);
    void refreshLibrary();
  }, [refreshLibrary]);

  return { userId, papers, nextCursor, totalPapers, libraryLoading, libraryError, paper, progress, saveStatus, saveError, recoveryWarning,
    refreshLibrary, openPaper, savePaper, importArxiv, clearPaper, deletePaper, updateProgress, updateSection, flush, resolveConflict, markPdfSaved };
}
