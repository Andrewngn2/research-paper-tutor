"use client";

import Link from "next/link";
import { flushSync } from "react-dom";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import type { PaperSummary } from "../lib/paper-workspaces";
import StreakCounter from "./streak-counter";
import FolderTree from "./folder-tree";
import UsageMeter from "./usage-meter";
import AuthNav from "./auth-nav";
import BrandLogo from "./brand-logo";
import { formatRelativeTime, paperDisplayName } from "../lib/paper-display";
import styles from "./paper-upload.module.css";

import { paperHref, paperSummaryHref, workspaceView, type WorkspaceView } from "../lib/workspace-routes";
export { paperHref, paperSummaryHref, workspaceView, type WorkspaceView };

export function byRecentActivity(papers: PaperSummary[]): PaperSummary[] {
  return [...papers].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** "New session" is the home page, so the pages here are the rest: the profile lives behind the streak and the account menu (fewer choices up top). */
const RESEARCH_ITEM = { name: "research" as const, href: "/dashboard/research", label: "Research", icon: "M6 2.5h4M6.75 2.5v4L3 12.1a.95.95 0 0 0 .8 1.4h8.4a.95.95 0 0 0 .8-1.4L9.25 6.5v-4M4.9 9.75h6.2" };
const NAV_ITEMS: { name: WorkspaceView["name"]; href: string; label: string; icon: string }[] = [
  { name: "library", href: "/dashboard/papers", label: "Library", icon: "M8 4.25C6.6 3.2 4.7 2.9 2.25 3v9.25c2.45-.1 4.35.2 5.75 1.25 1.4-1.05 3.3-1.35 5.75-1.25V3C11.3 2.9 9.4 3.2 8 4.25ZM8 4.25v9.25" },
  { name: "results", href: "/dashboard/results", label: "Results", icon: "M3 13.25V9M8 13.25V2.75M13 13.25V6" },
];

/* The collapsed choice is shared by every mount and survives reloads. Reading it through an external store keeps the
   server render (always expanded) and the first client render identical. */
const COLLAPSED_KEY = "rpt-sidebar-collapsed";
const COLLAPSED_EVENT = "rpt-sidebar-change";
function subscribeCollapsed(onChange: () => void) {
  window.addEventListener(COLLAPSED_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => { window.removeEventListener(COLLAPSED_EVENT, onChange); window.removeEventListener("storage", onChange); };
}
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}
function writeCollapsed(collapsed: boolean) {
  try { if (collapsed) localStorage.setItem(COLLAPSED_KEY, "1"); else localStorage.removeItem(COLLAPSED_KEY); } catch { /* The choice still applies until reload. */ }
  window.dispatchEvent(new Event(COLLAPSED_EVENT));
}

/** "⌘" on Apple platforms, "Ctrl" elsewhere. Rendered as "Ctrl" on the server and swapped in after hydration. */
export function useModifierLabel(): string {
  return useSyncExternalStore(
    () => () => {},
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"),
    () => "Ctrl",
  );
}

type Props = {
  view: WorkspaceView;
  papers: PaperSummary[];
  loading: boolean;
  error: string | null;
  activePaperId: string | null;
  onNewPaper: () => void;
  onRetry: () => void;
  streak: { count: number; answeredToday: boolean; loading: boolean };
  feedbackUrl?: string | null;
  /** Shows the Research entry (T0053) when the server enables the research workspace. */
  researchEnabled?: boolean;
};

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/** A flat list of papers whose title matches the search, most recently opened first. */
function SearchResults({ papers, query, activePaperId }: { papers: PaperSummary[]; query: string; activePaperId: string | null }) {
  const needle = query.trim().toLowerCase();
  const matches = byRecentActivity(papers).filter((paper) => {
    const name = paperDisplayName(paper.filename);
    return `${name.title} ${name.detail ?? ""}`.toLowerCase().includes(needle);
  });
  return (
    <section className={styles.tree} aria-labelledby="search-results-heading">
      <p className={styles.sidebarLabel} id="search-results-heading" role="status">{matches.length === 0 ? "No papers match" : `${matches.length} match${matches.length === 1 ? "" : "es"}`}</p>
      <ul className={styles.treeList}>
        {matches.map((paper) => {
          const current = paper.id === activePaperId;
          return (
            <li key={paper.id} className={styles.treeItem}>
              <div className={styles.treeRow} data-current={current || undefined}>
                <Link href={paperHref(paper.id)} className={styles.treeLabel} aria-current={current ? "page" : undefined}>
                  <span className={styles.treeText}>
                    <span className={styles.treeName}>{paperDisplayName(paper.filename).title}</span>
                    <span className={styles.treeMeta}>{formatRelativeTime(paper.updatedAt)}</span>
                  </span>
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Makes everything on the page except the open drawer and its backdrop `inert`, walking up from the drawer so content
 * rendered elsewhere (the research page, the main column) is covered too. Returns a function that undoes it.
 */
function inertOutside(drawer: HTMLElement, backdrop: HTMLElement | null): () => void {
  const changed: HTMLElement[] = [];
  for (let node: HTMLElement = drawer; node.parentElement && node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling === backdrop || !(sibling instanceof HTMLElement) || sibling.inert) continue;
      sibling.inert = true;
      changed.push(sibling);
    }
  }
  return () => { for (const element of changed) element.inert = false; };
}

const DRAWER_QUERY = "(max-width: 860px)";

function SidebarIcon() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11" /></svg>;
}

/**
 * The workspace sidebar: brand, "New session", the pages, your papers and folders, then streak, AI allowance and
 * account at the foot. On wide screens it collapses (button or Mod+B); under 860px it is a drawer behind a menu button.
 */
export default function WorkspaceNav({ view, papers, loading, error, activePaperId, onNewPaper, onRetry, streak, feedbackUrl = null, researchEnabled = false }: Props) {
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const drawerId = useId();
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const mod = useModifierLabel();

  // The open drawer is modal: focus moves in, the page behind is inert, and closing it (Escape, the backdrop, the close
  // button, a link) hands focus back to the menu button unless something else already took it. A passive effect: React
  // restores the pre-commit focus after layout cleanups, and a close sent through flushSync still runs it synchronously.
  useEffect(() => {
    const aside = drawer.current;
    if (!drawerOpen || !aside) return;
    const restore = inertOutside(aside, backdrop.current);
    if (!aside.contains(document.activeElement)) drawerClose.current?.focus();
    const wide = window.matchMedia(DRAWER_QUERY);
    const closeWhenWide = () => { if (!wide.matches) setDrawerOpen(false); };
    wide.addEventListener("change", closeWhenWide);
    const menu = menuButton.current;
    return () => {
      wide.removeEventListener("change", closeWhenWide);
      restore();
      const active = document.activeElement;
      if (!active || active === document.body || aside.contains(active)) menu?.focus({ preventScroll: true });
    };
  }, [drawerOpen]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        if (window.matchMedia(DRAWER_QUERY).matches) setDrawerOpen((open) => !open);
        else writeCollapsed(!readCollapsed());
      } else if (event.key === "/" && !event.metaKey && !event.ctrlKey && !isTyping(event.target)) {
        event.preventDefault();
        if (window.matchMedia(DRAWER_QUERY).matches) setDrawerOpen(true);
        else if (readCollapsed()) writeCollapsed(false);
        window.requestAnimationFrame(() => searchInput.current?.focus());
      } else if (event.key === "Escape" && !event.defaultPrevented && drawer.current?.dataset.open !== undefined) {
        // React's handlers share this document listener's target, so a control that used Escape itself (the search
        // field, a folder menu, the folder name field) marks it with preventDefault rather than stopping propagation.
        setDrawerOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  /** Following any link in the drawer closes it, so the page you chose is what you see. */
  function closeOnNavigate(event: MouseEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest("a")) setDrawerOpen(false);
  }

  const toggleLabel = `${collapsed ? "Show" : "Hide"} sidebar (${mod}+B)`;

  return (
    <>
      <div className={styles.mobileBar}>
        <button ref={menuButton} type="button" className={styles.iconButton} aria-expanded={drawerOpen} aria-controls={drawerId} aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></svg>
        </button>
        <Link className={styles.brand} href="/dashboard" aria-label="HUGRPT home"><BrandLogo variant="mark" decorative /></Link>
      </div>

      {collapsed && (
        <button type="button" className={`${styles.iconButton} ${styles.reopen}`} aria-label={toggleLabel} title={toggleLabel} onClick={() => writeCollapsed(false)}>
          <SidebarIcon />
        </button>
      )}

      <div ref={backdrop} className={styles.drawerBackdrop} data-open={drawerOpen || undefined} aria-hidden="true" onClick={() => setDrawerOpen(false)} />
      {/* Only the open mobile drawer is a dialog; on wide screens the sidebar stays a complementary landmark. */}
      <aside ref={drawer} id={drawerId} className={styles.librarySidebar} aria-label="Workspace" role={drawerOpen ? "dialog" : undefined} aria-modal={drawerOpen || undefined}
        data-collapsed={collapsed || undefined} data-open={drawerOpen || undefined} onClick={closeOnNavigate}>
        <div className={styles.sidebarTop}>
          <Link className={styles.brand} href="/dashboard" aria-label="HUGRPT home"><BrandLogo variant="mark" decorative /></Link>
          <button type="button" className={`${styles.iconButton} ${styles.collapseButton}`} aria-label={toggleLabel} title={toggleLabel} onClick={() => writeCollapsed(true)}>
            <SidebarIcon />
          </button>
          <button ref={drawerClose} type="button" className={`${styles.iconButton} ${styles.drawerClose}`} aria-label="Close menu" onClick={() => setDrawerOpen(false)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <button type="button" className={styles.sidebarNew} data-active={view.name === "home" || undefined} onClick={() => { flushSync(() => setDrawerOpen(false)); onNewPaper(); }}>
          <svg className={styles.plusIcon} viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
          New session
        </button>

        <nav aria-label="Workspace pages">
          <ul className={styles.navList}>
            {(researchEnabled ? [...NAV_ITEMS, RESEARCH_ITEM] : NAV_ITEMS).map((item) => {
              const current = view.name === item.name;
              return (
                <li key={item.name}>
                  <Link href={item.href} aria-current={current ? "page" : undefined} data-active={current || undefined}>
                    <svg className={styles.navIcon} viewBox="0 0 16 16" aria-hidden="true"><path d={item.icon} /></svg>
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className={styles.sidebarSearch}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
          <label className={styles.visuallyHidden} htmlFor={searchId}>Search your papers</label>
          <input ref={searchInput} id={searchId} type="search" placeholder="Search papers" autoComplete="off" value={query} onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); } }} />
          {!query && <kbd aria-hidden="true">/</kbd>}
        </div>

        <div className={styles.sidebarScroll}>
          {loading && papers.length === 0 && <p role="status" className={`${styles.sidebarNote} ${styles.working}`}>Loading your papers…</p>}
          {error && <div role="alert" className={styles.error}><p>{error}</p><button type="button" className={styles.retryGrade} onClick={onRetry}>Try again</button></div>}
          {query.trim()
            ? <SearchResults papers={papers} query={query} activePaperId={activePaperId} />
            : <FolderTree papers={byRecentActivity(papers)} activePaperId={activePaperId} onViewPaper={"paperId" in view} collapsed={collapsed} />}
        </div>

        <div className={styles.sidebarFoot}>
          <div className={styles.footRow}>
            <StreakCounter streak={streak.count} answeredToday={streak.answeredToday} loading={streak.loading} />
            <div className={styles.footMeter}><UsageMeter /></div>
          </div>
          {feedbackUrl && <a className="beta-feedback-link" href={feedbackUrl} target="_blank" rel="noopener noreferrer">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" /></svg>
            Send feedback
          </a>}
          <AuthNav />
        </div>
      </aside>
    </>
  );
}
