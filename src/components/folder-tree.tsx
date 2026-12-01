"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from "react";
import { buildFolderTree, wouldCreateCycle, type FolderNode, type PaperFolder } from "../lib/paper-folders";
import { isImeComposing } from "../lib/ime-enter";
import { formatRelativeTime, paperDisplayLabel, paperDisplayName } from "../lib/paper-display";
import type { PaperThreads } from "../lib/paper-threads";
import type { PaperSummary } from "../lib/paper-workspaces";
import { usePaperFolders } from "./use-paper-folders";
import { DocumentIcon, paperHref } from "./paper-library-sidebar";
import PaperThreadsList from "./paper-threads-list";
import styles from "./paper-upload.module.css";

const OPEN_KEY = "rpt-open-folders";
const DRAG_TYPE = "application/x-rpt-item";

type DragItem = { kind: "paper" | "folder"; id: string };
type Editing = { mode: "create"; parentId: string | null } | { mode: "rename"; folderId: string } | null;
type Menu = { kind: "paper" | "folder"; id: string } | null;

type Props = { papers: PaperSummary[]; activePaperId: string | null; onViewPaper: boolean; collapsed?: boolean };

/** `data-focus-key` values: where keyboard focus goes back to after a menu or rename closes the control holding it. */
const menuTriggerKey = (kind: "paper" | "folder", id: string) => `menu:${kind}:${id}`;
const folderKey = (id: string) => `folder:${id}`;
const NEW_FOLDER_KEY = "new-folder";

function readOpen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}

function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg className={styles.folderIcon} viewBox="0 0 16 16" aria-hidden="true">
      {open ? <path d="M1.8 4.2h4l1.4 1.5h6.9v1.2H5.3L3.4 12.8H1.8zM3.4 12.8l1.9-5.9h9.2l-1.9 5.9z" /> : <path d="M1.8 3.5h4.3l1.4 1.6h6.7v7.4H1.8z" />}
    </svg>
  );
}

/** The sidebar's file system: nested folders and the papers filed in them, with drag-and-drop and a menu fallback. */
export default function FolderTree({ papers, activePaperId, onViewPaper, collapsed = false }: Props) {
  const tree = usePaperFolders();
  // Folders arrive after hydration, so reading the saved open state up front cannot change the first render.
  const [open, setOpen] = useState<Set<string>>(() => (typeof window === "undefined" ? new Set() : readOpen()));
  const [editing, setEditing] = useState<Editing>(null);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState<Menu>(null);
  const [threadsCache, setThreadsCache] = useState<Map<string, PaperThreads>>(new Map());
  const [threadsOpen, setThreadsOpen] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLElement>(null);
  // Closing a menu or the rename field unmounts the focused control, so focus is handed back after the next render.
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    const key = pendingFocus.current;
    if (!key) return;
    pendingFocus.current = null;
    treeRef.current?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
  });

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => { if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) setMenu(null); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [menu]);

  const byId = new Map(papers.map((paper) => [paper.id, paper]));
  const { roots, unfiledPaperIds } = buildFolderTree(tree.folders, tree.placements, papers.map(({ id }) => id));
  const folderName = (id: string) => tree.folders.find((folder) => folder.id === id)?.name ?? "";

  function toggle(folderId: string, force?: boolean) {
    setOpen((current) => {
      const next = new Set(current);
      if (force ?? !next.has(folderId)) next.add(folderId); else next.delete(folderId);
      try { localStorage.setItem(OPEN_KEY, JSON.stringify([...next])); } catch { /* Open state is a convenience only. */ }
      return next;
    });
  }

  const rememberThreads = useCallback((paperId: string, threads: PaperThreads) => {
    setThreadsCache((current) => new Map(current).set(paperId, threads));
  }, []);

  function toggleThreads(paperId: string) {
    setThreadsOpen((current) => {
      const next = new Set(current);
      if (!next.delete(paperId)) next.add(paperId);
      return next;
    });
  }

  /** Closes the open menu and, for keyboard users, puts focus back on the given control once it re-renders. */
  function closeMenu(focusKey: string) {
    setMenu(null);
    pendingFocus.current = focusKey;
  }

  /** Escape closes the menu from its trigger or its items; preventDefault keeps the mobile drawer around it open. */
  function onMenuKey(event: KeyboardEvent<HTMLElement>, kind: "paper" | "folder", id: string) {
    if (event.key !== "Escape" || menu?.kind !== kind || menu.id !== id) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu(menuTriggerKey(kind, id));
  }

  function startCreate(parentId: string | null) {
    setMenu(null);
    if (parentId) toggle(parentId, true);
    setDraft("");
    setEditing({ mode: "create", parentId });
  }

  function startRename(folder: PaperFolder) {
    setMenu(null);
    setDraft(folder.name);
    setEditing({ mode: "rename", folderId: folder.id });
  }

  /** Where focus returns when the name field closes from the keyboard: the renamed folder, or where creating began. */
  function editReturnKey(current: NonNullable<Editing>) {
    if (current.mode === "rename") return folderKey(current.folderId);
    return current.parentId ? folderKey(current.parentId) : NEW_FOLDER_KEY;
  }

  async function commit(returnFocus = false) {
    const current = editing;
    const name = draft.trim();
    setEditing(null);
    if (current && returnFocus) pendingFocus.current = editReturnKey(current);
    if (!current || !name) return;
    if (current.mode === "create") await tree.create(name, current.parentId);
    else if (name !== folderName(current.folderId)) await tree.rename(current.folderId, name);
  }

  function onEditKey(event: KeyboardEvent<HTMLInputElement>) {
    // Enter and Escape also confirm or cancel an IME conversion; the name field acts only once composing has ended.
    if (isImeComposing(event.nativeEvent)) return;
    if (event.key === "Enter") { event.preventDefault(); void commit(true); }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (editing) pendingFocus.current = editReturnKey(editing);
      setEditing(null);
    }
  }

  function remove(folder: PaperFolder) {
    const confirmed = window.confirm(`Delete “${folder.name}” and any folders inside it? Papers inside move to Unfiled; no paper is deleted.`);
    closeMenu(confirmed ? NEW_FOLDER_KEY : menuTriggerKey("folder", folder.id));
    if (confirmed) void tree.remove(folder.id);
  }

  function moveItem(item: DragItem, folderId: string | null) {
    if (item.kind === "paper") {
      const current = tree.placements.find(({ paperId }) => paperId === item.id)?.folderId ?? null;
      if (current !== folderId) void tree.place(item.id, folderId);
    } else if (item.id !== folderId) {
      const folder = tree.folders.find(({ id }) => id === item.id);
      if (!folder || folder.parentId === folderId) return;
      if (folderId && wouldCreateCycle(tree.folders, item.id, folderId)) return;
      void tree.move(item.id, folderId);
    }
    if (folderId) toggle(folderId, true);
  }

  function dragStart(event: DragEvent, item: DragItem) {
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
    event.dataTransfer.effectAllowed = "move";
    setDragging(true);
  }
  function dragOver(event: DragEvent, target: string) {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTarget !== target) setDropTarget(target);
  }
  function drop(event: DragEvent, folderId: string | null) {
    event.preventDefault();
    setDropTarget(null);
    setDragging(false);
    try { moveItem(JSON.parse(event.dataTransfer.getData(DRAG_TYPE)) as DragItem, folderId); } catch { /* Not one of ours. */ }
  }
  const dragEnd = () => { setDragging(false); setDropTarget(null); };

  function editRow(depth: number) {
    return (
      <li className={styles.treeEdit} style={{ "--depth": depth } as CSSProperties}>
        <FolderIcon open={false} />
        <input
          autoFocus
          aria-label={editing?.mode === "create" ? "New folder name" : "Folder name"}
          value={draft}
          maxLength={80}
          placeholder="Folder name"
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={onEditKey}
          onBlur={() => void commit()}
        />
      </li>
    );
  }

  function paperRow(paperId: string, depth: number) {
    const paper = byId.get(paperId);
    if (!paper) return null;
    const name = paperDisplayName(paper.filename);
    const current = paperId === activePaperId && onViewPaper;
    const threadsId = `paper-threads-${paperId}`;
    return (
      <li key={paperId} className={styles.treeItem} style={{ "--depth": depth } as CSSProperties}>
        <div className={styles.treeRow} data-current={current || undefined}>
          {!collapsed && (
            <button type="button" className={styles.threadToggle} style={{ "--depth": depth } as CSSProperties} aria-expanded={threadsOpen.has(paperId)} aria-controls={threadsOpen.has(paperId) ? threadsId : undefined}
              aria-label={`Show conversations about ${name.title}`} onClick={() => toggleThreads(paperId)}>
              <svg className={styles.threadChevron} data-open={threadsOpen.has(paperId) || undefined} viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
            </button>
          )}
          <Link href={paperHref(paperId)} className={styles.treeLabel} aria-current={current ? "page" : undefined} title={paperDisplayLabel(paper.filename)}
            draggable onDragStart={(event) => dragStart(event, { kind: "paper", id: paperId })} onDragEnd={dragEnd}>
            <DocumentIcon />
            <span className={styles.treeText}>
              <span className={styles.treeName}>{name.title}</span>
              <span className={styles.treeMeta}>{formatRelativeTime(paper.updatedAt)}</span>
            </span>
          </Link>
          <button type="button" className={styles.treeMore} data-focus-key={menuTriggerKey("paper", paperId)} aria-label={`Actions for ${name.title}`} aria-expanded={menu?.kind === "paper" && menu.id === paperId}
            onKeyDown={(event) => onMenuKey(event, "paper", paperId)} onClick={() => setMenu(menu?.id === paperId ? null : { kind: "paper", id: paperId })}>⋯</button>
        </div>
        {!collapsed && threadsOpen.has(paperId) && <PaperThreadsList id={threadsId} paperId={paperId} paperTitle={name.title} cached={threadsCache.get(paperId) ?? null} onLoaded={rememberThreads} />}
        {menu?.kind === "paper" && menu.id === paperId && (
          <div ref={menuRef} className={styles.treeMenu} role="group" aria-label={`Move ${name.title}`} onKeyDown={(event) => onMenuKey(event, "paper", paperId)}>
            <p>Move to</p>
            <button type="button" onClick={() => { closeMenu(menuTriggerKey("paper", paperId)); moveItem({ kind: "paper", id: paperId }, null); }}>Unfiled</button>
            {tree.folders.slice().sort((a, b) => a.name.localeCompare(b.name)).map((folder) => (
              <button key={folder.id} type="button" onClick={() => { closeMenu(menuTriggerKey("paper", paperId)); moveItem({ kind: "paper", id: paperId }, folder.id); }}>{folder.name}</button>
            ))}
          </div>
        )}
      </li>
    );
  }

  function folderRow(node: FolderNode, depth: number) {
    const { folder } = node;
    const expanded = open.has(folder.id);
    const count = node.paperIds.length + node.children.length;
    if (editing?.mode === "rename" && editing.folderId === folder.id) return <li key={folder.id}><ul className={styles.treeList}>{editRow(depth)}</ul></li>;
    return (
      <li key={folder.id} className={styles.treeItem} style={{ "--depth": depth } as CSSProperties}>
        <div className={styles.treeRow} data-drop={dropTarget === folder.id || undefined}
          onDragOver={(event) => dragOver(event, folder.id)} onDragLeave={() => setDropTarget(null)} onDrop={(event) => drop(event, folder.id)}>
          <button type="button" className={styles.treeLabel} data-focus-key={folderKey(folder.id)} aria-expanded={expanded} onClick={() => toggle(folder.id)}
            draggable onDragStart={(event) => dragStart(event, { kind: "folder", id: folder.id })} onDragEnd={dragEnd}>
            <span className={styles.treeChevron} data-open={expanded || undefined} aria-hidden="true">▸</span>
            <FolderIcon open={expanded} />
            <span className={styles.treeName}>{folder.name}</span>
            {count > 0 && <span className={styles.treeCount}>{count}</span>}
          </button>
          <button type="button" className={styles.treeMore} data-focus-key={menuTriggerKey("folder", folder.id)} aria-label={`Actions for folder ${folder.name}`} aria-expanded={menu?.kind === "folder" && menu.id === folder.id}
            onKeyDown={(event) => onMenuKey(event, "folder", folder.id)} onClick={() => setMenu(menu?.id === folder.id ? null : { kind: "folder", id: folder.id })}>⋯</button>
        </div>
        {menu?.kind === "folder" && menu.id === folder.id && (
          <div ref={menuRef} className={styles.treeMenu} role="group" aria-label={`Folder ${folder.name}`} onKeyDown={(event) => onMenuKey(event, "folder", folder.id)}>
            <button type="button" onClick={() => startCreate(folder.id)}>New folder inside</button>
            <button type="button" onClick={() => startRename(folder)}>Rename</button>
            {folder.parentId && <button type="button" onClick={() => { closeMenu(menuTriggerKey("folder", folder.id)); moveItem({ kind: "folder", id: folder.id }, null); }}>Move to top level</button>}
            <button type="button" className={styles.treeDanger} onClick={() => remove(folder)}>Delete folder</button>
          </div>
        )}
        {expanded && (
          <ul className={styles.treeList}>
            {editing?.mode === "create" && editing.parentId === folder.id && editRow(depth + 1)}
            {node.children.map((child) => folderRow(child, depth + 1))}
            {node.paperIds.map((paperId) => paperRow(paperId, depth + 1))}
            {count === 0 && !(editing?.mode === "create" && editing.parentId === folder.id) && <li className={styles.treeEmpty} style={{ "--depth": depth + 1 } as CSSProperties}>Drag papers here</li>}
          </ul>
        )}
      </li>
    );
  }

  return (
    <section ref={treeRef} className={styles.tree} aria-labelledby="files-heading">
      <div className={styles.treeHeader} data-drop={dropTarget === "root" || undefined}
        onDragOver={(event) => dragOver(event, "root")} onDragLeave={() => setDropTarget(null)} onDrop={(event) => drop(event, null)}>
        <p className={styles.sidebarLabel} id="files-heading">Papers</p>
        <button type="button" className={styles.treeAdd} data-focus-key={NEW_FOLDER_KEY} aria-label="New folder" title="New folder" disabled={tree.status !== "ready"} onClick={() => startCreate(null)}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 3.5h4.3l1.4 1.6h6.7v7.4H1.8zM8 7v4M6 9h4" /></svg>
        </button>
      </div>
      {tree.error && <p className={styles.treeError} role="alert">{tree.error}{tree.status === "unavailable" && <> <button type="button" className={styles.textButton} onClick={() => void tree.reload()}>Retry</button></>}</p>}
      {tree.status === "loading" && <p className={`${styles.sidebarNote} ${styles.working}`} role="status">Loading folders…</p>}
      <ul className={styles.treeList} role="list">
        {editing?.mode === "create" && editing.parentId === null && editRow(0)}
        {roots.map((node) => folderRow(node, 0))}
        {unfiledPaperIds.map((paperId) => paperRow(paperId, 0))}
      </ul>
      {dragging && <div className={styles.treeRootDrop} data-drop={dropTarget === "root-bottom" || undefined}
        onDragOver={(event) => dragOver(event, "root-bottom")} onDragLeave={() => setDropTarget(null)} onDrop={(event) => drop(event, null)}>Drop here to unfile</div>}
      {papers.length === 0 && tree.folders.length === 0 && tree.status === "ready" && <p className={styles.sidebarNote}>Papers you open appear here. Drag them into folders to group them.</p>}
    </section>
  );
}
