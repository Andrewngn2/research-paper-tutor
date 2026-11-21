/**
 * Evidence assembly (Milestone 16, T0050; plan §8.2, §6.5–6.7).
 *
 * Turns already-retrieved, already-authorized candidates into the one {@link EvidencePack} that generation, citation
 * validation, persistence and evaluation share. Pure and deterministic: the same input always gives the same pack.
 *
 * Rules, in the plan's order:
 * 1. Authorization: every item's `paperVersionId` is re-checked against the authorized set (defense in depth). An
 *    unauthorized selection throws; unauthorized candidates and notes are dropped and counted.
 * 2. Selection first: `S0` and its required neighbors come before any retrieved item and are never dropped.
 * 3. Dedupe by element: candidates of one build whose `elementIds` overlap are merged; the union keeps the best rank,
 *    every retrieval source and every element. A retrieved candidate that overlaps a required neighbor merges into it.
 *    Candidates that overlap `S0` are kept separately: `S0` is the reader's exact selection and is never rewritten.
 * 4. Order: S0, then neighbors in reading order, then retrieved items grouped by paper (best-ranked paper first) and
 *    within a paper in reading order (`ordinal`), which also groups them by section.
 * 5. Parent expansion: two or more surviving `paper_text` children of one parent are replaced by the parent span when
 *    the parent is at most `maxParentTokens`. Equation, table and caption children keep their own item, so their
 *    label and LaTeX are not lost.
 * 6. Budget: retrieved items are kept best rank first while they fit in `paperTokens` (after S0 and neighbors) and
 *    `maxRetrievedItems`; the first one that does not fit and every lower-ranked one is dropped. Notes fill
 *    `noteTokens` in the order given. `truncated` records any drop.
 * 7. Conflicts are never merged or resolved here; items are merged only when they share an element.
 * 8. Text and LaTeX pass through unchanged.
 */
import { EvidencePackSchema, RetrievalSourceSchema, type EvidenceItem, type EvidencePack } from "../research/contracts.ts";

/** §6.2: token estimates use 4 characters per token until measured. */
export const CHARS_PER_TOKEN = 4;

export type EvidenceBudget = {
  /** Paper evidence, including S0 and its neighbors (§6.6: 6,000). */
  paperTokens: number;
  /** User notes, on top of paper evidence (§6.6: 1,000). */
  noteTokens: number;
  /** Retrieved items after S0 and neighbors (§6.6: 8 for `ask`). */
  maxRetrievedItems: number;
  /** Parent expansion applies only to parents up to this size (§6.6: 1,500). */
  maxParentTokens: number;
};

export const DEFAULT_EVIDENCE_BUDGET: EvidenceBudget = { paperTokens: 6_000, noteTokens: 1_000, maxRetrievedItems: 8, maxParentTokens: 1_500 };

type PaperEvidenceKind = Exclude<EvidenceItem["kind"], "selection" | "user_note">;
type RetrievalSource = EvidenceItem["retrieval"]["sources"][number];

/** A section-parent chunk (§6.2): the span that replaces two or more of its children. */
export type ParentSpan = Pick<EvidenceItem, "elementIds" | "sectionPath" | "pages" | "text"> & {
  /** Stable parent chunk ID, shared by its children. */
  id: string;
  ordinal: number;
};

/** A retrieved paper span before an evidence ID is assigned. */
export type PaperEvidenceCandidate = Omit<EvidenceItem, "id" | "kind" | "origin" | "buildId"> & {
  kind: PaperEvidenceKind;
  buildId: string;
  /** Reading-order ordinal of the candidate's first element in its build. */
  ordinal: number;
  parent?: ParentSpan;
};

/** The reader's selection, already resolved to stored page text (§7.7). */
export type SelectionEvidence = Omit<EvidenceItem, "id" | "kind" | "origin" | "buildId"> & { buildId: string };

/** A note the reader attached, or the note on the highlight being asked about (§7.8). */
export type NoteEvidence = { paperVersionId: string; text: string; sectionPath?: string[]; pages?: number[] };

export type EvidenceAssemblyInput = {
  authorizedPaperVersionIds: readonly string[];
  indexVersionIds: readonly string[];
  selection?: { item: SelectionEvidence; neighbors: readonly PaperEvidenceCandidate[] };
  candidates: readonly PaperEvidenceCandidate[];
  notes?: readonly NoteEvidence[];
  budget?: Partial<EvidenceBudget>;
};

export type EvidenceAssembly = {
  /** `null` when nothing survives: the caller answers "insufficient evidence" without a generation call (§6.6). */
  pack: EvidencePack | null;
  /** Candidates and notes dropped by the authorization re-check. Non-zero means retrieval has a bug: log it. */
  droppedUnauthorized: number;
};

export class EvidenceAuthorizationError extends Error {
  constructor() {
    super("The selection is not in an authorized paper version.");
    this.name = "EvidenceAuthorizationError";
  }
}

type Draft = {
  kind: PaperEvidenceKind;
  paperVersionId: string;
  buildId: string;
  elementIds: string[];
  sectionPath: string[];
  pages: number[];
  label?: string;
  text: string;
  latex?: string;
  sources: RetrievalSource[];
  fusedRank?: number;
  ordinal: number;
  /** Input position, the deterministic tie-breaker. */
  index: number;
  required: boolean;
  parent?: ParentSpan;
};

const SOURCE_ORDER = RetrievalSourceSchema.options;
const MIN_TEXT_OVERLAP = 8;

export function estimateTokens(text: string, latex?: string): number {
  return Math.ceil((text.length + (latex?.length ?? 0)) / CHARS_PER_TOKEN);
}

const draftTokens = (draft: Pick<Draft, "text" | "latex">) => estimateTokens(draft.text, draft.latex);
const rankOf = (draft: Draft) => draft.fusedRank ?? Number.POSITIVE_INFINITY;
const byRank = (a: Draft, b: Draft) => rankOf(a) - rankOf(b) || a.index - b.index;
const byReadingOrder = (a: Draft, b: Draft) => a.ordinal - b.ordinal || a.index - b.index;

function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

function sortedSources(sources: Iterable<RetrievalSource>): RetrievalSource[] {
  const present = new Set(sources);
  return SOURCE_ORDER.filter((source) => present.has(source));
}

function toDraft(candidate: PaperEvidenceCandidate, index: number, required: boolean): Draft {
  return {
    kind: candidate.kind,
    paperVersionId: candidate.paperVersionId,
    buildId: candidate.buildId,
    elementIds: [...candidate.elementIds],
    sectionPath: [...candidate.sectionPath],
    pages: [...candidate.pages],
    label: candidate.label,
    text: candidate.text,
    latex: candidate.latex,
    sources: [...candidate.retrieval.sources],
    fusedRank: candidate.retrieval.fusedRank,
    ordinal: candidate.ordinal,
    index,
    required,
    parent: candidate.parent,
  };
}

/** The longest suffix of `first` (at least {@link MIN_TEXT_OVERLAP} characters) that starts `second`, or 0. */
function overlapLength(first: string, second: string): number {
  for (let length = Math.min(first.length, second.length); length >= MIN_TEXT_OVERLAP; length -= 1) {
    if (first.endsWith(second.slice(0, length))) return length;
  }
  return 0;
}

/** Joins two texts of merged candidates: containment wins, then a suffix/prefix overlap (sentence-split chunks). */
export function joinOverlapping(first: string, second: string): string {
  if (first.includes(second)) return first;
  if (second.includes(first)) return second;
  const forward = overlapLength(first, second);
  if (forward > 0) return first + second.slice(forward);
  const backward = overlapLength(second, first);
  if (backward > 0) return second + first.slice(backward);
  return `${first}\n${second}`;
}

function mergeCluster(members: Draft[]): Draft {
  const ranked = [...members].sort(byRank);
  const ordered = [...members].sort(byReadingOrder);
  const best = ranked[0];
  const special = ranked.find((member) => member.kind !== "paper_text");
  const ranks = members.flatMap((member) => (member.fusedRank === undefined ? [] : [member.fusedRank]));
  return {
    kind: special?.kind ?? "paper_text",
    paperVersionId: best.paperVersionId,
    buildId: best.buildId,
    elementIds: unique(ordered.flatMap((member) => member.elementIds)).sort(),
    sectionPath: ordered[0].sectionPath,
    pages: unique(members.flatMap((member) => member.pages)).sort((a, b) => a - b),
    label: special?.label ?? ranked.find((member) => member.label)?.label,
    text: ordered.slice(1).reduce((text, member) => joinOverlapping(text, member.text), ordered[0].text),
    latex: ranked.find((member) => member.latex)?.latex,
    sources: sortedSources(members.flatMap((member) => member.sources)),
    fusedRank: ranks.length > 0 ? Math.min(...ranks) : undefined,
    ordinal: ordered[0].ordinal,
    index: Math.min(...members.map((member) => member.index)),
    required: members.some((member) => member.required),
    parent: ranked.find((member) => member.parent)?.parent,
  };
}

/** Rule 3: merges drafts of one build that share an element (transitively). */
function dedupeByElement(drafts: Draft[]): Draft[] {
  const parentOf = drafts.map((_, index) => index);
  const find = (index: number): number => (parentOf[index] === index ? index : (parentOf[index] = find(parentOf[index])));
  const owner = new Map<string, number>();
  drafts.forEach((draft, index) => {
    for (const elementId of draft.elementIds) {
      const key = `${draft.buildId}|${elementId}`;
      const previous = owner.get(key);
      if (previous === undefined) owner.set(key, index);
      else parentOf[find(index)] = find(previous);
    }
  });
  const clusters = new Map<number, Draft[]>();
  drafts.forEach((draft, index) => {
    const root = find(index);
    clusters.set(root, [...(clusters.get(root) ?? []), draft]);
  });
  return [...clusters.values()].map((members) => (members.length === 1 ? members[0] : mergeCluster(members)));
}

/** Rule 5: two or more `paper_text` children of one bounded parent become the parent span. */
function expandParents(drafts: Draft[], maxParentTokens: number): Draft[] {
  const groups = new Map<string, { parent: ParentSpan; children: Draft[] }>();
  for (const draft of drafts) {
    const parent = draft.parent;
    if (draft.required || draft.kind !== "paper_text" || !parent || estimateTokens(parent.text) > maxParentTokens) continue;
    const key = `${draft.buildId}|${parent.id}`;
    const group = groups.get(key) ?? { parent, children: [] };
    group.children.push(draft);
    groups.set(key, group);
  }
  const replaced = new Set<Draft>();
  const parents: Draft[] = [];
  for (const { parent, children } of groups.values()) {
    if (children.length < 2) continue;
    children.forEach((child) => replaced.add(child));
    const merged = mergeCluster(children);
    parents.push({
      ...merged,
      kind: "paper_text",
      elementIds: unique([...parent.elementIds, ...merged.elementIds]).sort(),
      sectionPath: [...parent.sectionPath],
      pages: unique([...parent.pages, ...merged.pages]).sort((a, b) => a - b),
      label: undefined,
      text: parent.text,
      latex: undefined,
      ordinal: parent.ordinal,
      parent: undefined,
    });
  }
  return [...drafts.filter((draft) => !replaced.has(draft)), ...parents];
}

/** Rule 6: the longest best-ranked prefix that fits the remaining paper budget and the item cap. */
function fitBudget(retrieved: Draft[], tokensLeft: number, maxItems: number): { kept: Draft[]; dropped: boolean } {
  const ranked = [...retrieved].sort(byRank);
  const kept: Draft[] = [];
  let used = 0;
  for (const draft of ranked) {
    const tokens = draftTokens(draft);
    if (kept.length >= maxItems || used + tokens > tokensLeft) break;
    kept.push(draft);
    used += tokens;
  }
  return { kept, dropped: kept.length < ranked.length };
}

/** Rule 4: papers by their best-ranked item, then reading order within each paper. */
function paperOrder(drafts: Draft[]): Draft[] {
  const best = new Map<string, Draft>();
  for (const draft of [...drafts].sort(byRank)) if (!best.has(draft.paperVersionId)) best.set(draft.paperVersionId, draft);
  const paperRank = new Map([...best.keys()].map((paper, position) => [paper, position]));
  return [...drafts].sort((a, b) => (paperRank.get(a.paperVersionId) ?? 0) - (paperRank.get(b.paperVersionId) ?? 0) || byReadingOrder(a, b));
}

function toItem(draft: Draft, id: string): EvidenceItem {
  return {
    id,
    kind: draft.kind,
    origin: "paper",
    paperVersionId: draft.paperVersionId,
    buildId: draft.buildId,
    elementIds: draft.elementIds,
    sectionPath: draft.sectionPath,
    pages: draft.pages,
    ...(draft.label ? { label: draft.label } : {}),
    text: draft.text,
    ...(draft.latex ? { latex: draft.latex } : {}),
    retrieval: { sources: draft.sources, ...(draft.fusedRank === undefined ? {} : { fusedRank: draft.fusedRank }) },
  };
}

function selectionItem(selection: SelectionEvidence): EvidenceItem {
  return {
    id: "S0",
    kind: "selection",
    origin: "paper",
    paperVersionId: selection.paperVersionId,
    buildId: selection.buildId,
    elementIds: [...selection.elementIds],
    sectionPath: [...selection.sectionPath],
    pages: [...selection.pages],
    ...(selection.label ? { label: selection.label } : {}),
    text: selection.text,
    ...(selection.latex ? { latex: selection.latex } : {}),
    retrieval: { sources: sortedSources(selection.retrieval.sources), ...(selection.retrieval.fusedRank === undefined ? {} : { fusedRank: selection.retrieval.fusedRank }) },
  };
}

function noteItems(notes: readonly NoteEvidence[], noteTokens: number): { items: EvidenceItem[]; dropped: boolean } {
  const items: EvidenceItem[] = [];
  let used = 0;
  for (const note of notes) {
    const tokens = estimateTokens(note.text);
    if (used + tokens > noteTokens) break;
    used += tokens;
    items.push({
      id: `U${items.length + 1}`,
      kind: "user_note",
      origin: "user",
      paperVersionId: note.paperVersionId,
      elementIds: [],
      sectionPath: [...(note.sectionPath ?? [])],
      pages: [...(note.pages ?? [])],
      text: note.text,
      retrieval: { sources: [] },
    });
  }
  return { items, dropped: items.length < notes.length };
}

/** Assembles the evidence pack for one question (§8.2). Throws {@link EvidenceAuthorizationError} for a foreign selection. */
export function assembleEvidencePack(input: EvidenceAssemblyInput): EvidenceAssembly {
  const budget = { ...DEFAULT_EVIDENCE_BUDGET, ...input.budget };
  const authorized = new Set(input.authorizedPaperVersionIds);
  const isAuthorized = (value: { paperVersionId: string }) => authorized.has(value.paperVersionId);

  if (input.selection && !isAuthorized(input.selection.item)) throw new EvidenceAuthorizationError();
  const neighbors = input.selection?.neighbors ?? [];
  const allNotes = input.notes ?? [];
  const papers = [...neighbors, ...input.candidates];
  const droppedUnauthorized = papers.filter((candidate) => !isAuthorized(candidate)).length + allNotes.filter((note) => !isAuthorized(note)).length;

  const drafts = papers.flatMap((candidate, index) => (isAuthorized(candidate) ? [toDraft(candidate, index, index < neighbors.length)] : []));
  const expanded = expandParents(dedupeByElement(drafts), budget.maxParentTokens);
  const required = expanded.filter((draft) => draft.required).sort(byReadingOrder);
  const selection = input.selection ? selectionItem(input.selection.item) : undefined;
  const requiredTokens = (selection ? estimateTokens(selection.text, selection.latex) : 0) + required.reduce((sum, draft) => sum + draftTokens(draft), 0);
  const retrieved = fitBudget(expanded.filter((draft) => !draft.required), budget.paperTokens - requiredTokens, budget.maxRetrievedItems);
  const notes = noteItems(allNotes.filter(isAuthorized), budget.noteTokens);

  const paperDrafts = [...required, ...paperOrder(retrieved.kept)];
  const items = [...(selection ? [selection] : []), ...paperDrafts.map((draft, position) => toItem(draft, `E${position + 1}`)), ...notes.items];
  if (items.length === 0) return { pack: null, droppedUnauthorized };

  const pack = EvidencePackSchema.parse({
    items,
    tokenEstimate: items.reduce((sum, item) => sum + estimateTokens(item.text, item.latex), 0),
    truncated: retrieved.dropped || notes.dropped,
    indexVersionIds: [...input.indexVersionIds],
  });
  return { pack, droppedUnauthorized };
}
