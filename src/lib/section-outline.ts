import { z } from "zod";

/** A saved section, as stored with the paper. Outline state never changes these. */
export type OutlineSourceSection = { id: string; title: string; order: number; content: string };

/** A section the learner works through: a saved section, or a run of saved sections merged together. */
export type LearningSection = OutlineSourceSection;

/** One row of the outline: a learning section plus how it was formed and whether it is skipped. */
export type OutlineEntry = {
  section: LearningSection;
  /** Saved section ids in this row, in reading order. Two or more when merged. */
  memberIds: string[];
  merged: boolean;
  skipped: boolean;
};

export type BadSplitWarning = {
  reason: "few-sections" | "dominant-section";
  sectionCount: number;
  totalCharacters: number;
  totalWords: number;
  largestTitle: string;
  largestShare: number;
};

const outlineSectionId = z.string().min(1).max(120);

/**
 * Per-paper outline choices, stored in the workspace progress JSON. Ids always name saved sections.
 * `mergedWithPrevious` marks a saved section that is joined onto the section before it.
 */
export const SectionOutlineSchema = z.object({
  reviewed: z.boolean(),
  skipped: z.array(outlineSectionId).max(1_000),
  mergedWithPrevious: z.array(outlineSectionId).max(1_000),
}).strict();

export type SectionOutline = z.infer<typeof SectionOutlineSchema>;

/** A paper with at least this much text should split into several sections. */
export const LONG_PAPER_CHARACTERS = 20_000;
export const MIN_SECTIONS_FOR_LONG_PAPER = 3;
/** A section holding this share of a long paper's text suggests headings were missed. */
export const DOMINANT_SECTION_SHARE = 0.6;
const WORDS_PER_MINUTE = 200;
const MAX_TITLE_LENGTH = 200;
const MERGED_ID = /^merged-(\d{1,6})-(\d{1,6})$/;
// "References", "7 References", "A. Appendix", "Appendix B: Proofs", "VI. Acknowledgments", "Appendices".
const BACK_MATTER_TITLE = /^(?:(?:\d+(?:\.\d+)*|[a-z]|[ivxlc]+)[.):]?\s+)?(?:references|bibliography|acknowledge?ments?|appendix(?:es)?|appendices)\b/i;

/** True for bibliographies, acknowledgments and appendices, which start skipped in a new paper's outline. */
export function isBackMatterTitle(title: string): boolean {
  return BACK_MATTER_TITLE.test(title.trim());
}

/** Shorter than this, "Front matter" is a notice (a licence, a title page), not something to learn (T0113). */
export const SHORT_FRONT_MATTER_CHARACTERS = 400;

/**
 * True for the text before a paper's first heading when it is only a short notice. Front matter that is longer, or
 * that mentions an abstract (a PDF whose abstract has no heading), stays included.
 */
export function isShortFrontMatter({ title, content }: Pick<OutlineSourceSection, "title" | "content">): boolean {
  const text = content.trim();
  return title.trim().toLowerCase() === "front matter" && text.length < SHORT_FRONT_MATTER_CHARACTERS && !/\babstract\b/i.test(text);
}

const ABSTRACT_TITLE = /^(?:\d+[.):]?\s+)?abstract\b/i;

/**
 * The titled sections above a paper's "Abstract" heading: its title, authors and affiliations. Text labelled "Front
 * matter" had no heading of its own, so {@link isShortFrontMatter} decides about that.
 */
function titlePageSections(sections: readonly OutlineSourceSection[]): OutlineSourceSection[] {
  const ordered = byOrder(sections);
  const abstract = ordered.findIndex(({ title }) => ABSTRACT_TITLE.test(title.trim()));
  // An "Abstract" deep in the document is not this paper's own.
  return abstract > 0 && abstract <= 3 ? ordered.slice(0, abstract).filter(({ title }) => title.trim().toLowerCase() !== "front matter") : [];
}

/**
 * The outline a newly saved paper starts with, not yet reviewed by the learner: back matter skipped, and the title
 * page and a short front matter too while something else is left to learn. The learner can include any of them again.
 */
export function defaultSectionOutline(sections: readonly OutlineSourceSection[]): SectionOutline {
  const skipped = new Set(sections.filter(({ title }) => isBackMatterTitle(title)).map(({ id }) => id));
  const titlePage = new Set(titlePageSections(sections).map(({ id }) => id));
  const frontMatter = sections.filter((section) => !skipped.has(section.id) && (titlePage.has(section.id) || isShortFrontMatter(section)));
  const leftToLearn = sections.filter(({ id }) => !skipped.has(id)).length - frontMatter.length;
  if (leftToLearn > 0) for (const { id } of frontMatter) skipped.add(id);
  return { reviewed: false, skipped: sortedIds(sections, skipped), mergedWithPrevious: [] };
}

/** Progress saved before outlines existed has no outline: every section is included and nothing is merged. */
export function outlineOrLegacy(outline: SectionOutline | undefined): SectionOutline {
  return outline ?? { reviewed: true, skipped: [], mergedWithPrevious: [] };
}

/** Stable id for a merged run of saved sections; unmerged sections keep their own ids and generation caches. */
export function mergedSectionId(firstOrder: number, lastOrder: number): string {
  return `merged-${firstOrder}-${lastOrder}`;
}

function byOrder(sections: readonly OutlineSourceSection[]): OutlineSourceSection[] {
  return [...sections].sort((a, b) => a.order - b.order);
}

function sortedIds(sections: readonly OutlineSourceSection[], ids: Iterable<string>): string[] {
  const wanted = new Set(ids);
  return byOrder(sections).filter(({ id }) => wanted.has(id)).map(({ id }) => id);
}

function mergeMembers(members: readonly OutlineSourceSection[]): LearningSection {
  const [first] = members;
  if (members.length === 1) return { id: first.id, title: first.title, order: first.order, content: first.content };
  const last = members[members.length - 1];
  const title = members.map((member) => member.title).join(" + ");
  return {
    id: mergedSectionId(first.order, last.order),
    title: title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1)}…` : title,
    order: first.order,
    // Later members get their heading back so the merged passage still reads as the paper does.
    content: members.map((member, index) => index === 0 ? member.content : `${member.title}\n\n${member.content}`).join("\n\n"),
  };
}

/** The outline rows for a paper: saved sections grouped by merges, each marked skipped or included. */
export function buildSectionOutline(sections: readonly OutlineSourceSection[], outline: SectionOutline | undefined): OutlineEntry[] {
  const state = outlineOrLegacy(outline);
  const skipped = new Set(state.skipped);
  const merged = new Set(state.mergedWithPrevious);
  const groups: OutlineSourceSection[][] = [];
  for (const section of byOrder(sections)) {
    const current = groups[groups.length - 1];
    if (current && merged.has(section.id)) current.push(section);
    else groups.push([section]);
  }
  // A merged row follows its first section's skip state; the outline only merges rows that are both included.
  return groups.map((members) => ({
    section: mergeMembers(members),
    memberIds: members.map(({ id }) => id),
    merged: members.length > 1,
    skipped: skipped.has(members[0].id),
  }));
}

/** Sections shown in lesson navigation, progress totals and completion: every row that is not skipped. */
export function navigableSections(entries: readonly OutlineEntry[]): LearningSection[] {
  return entries.filter(({ skipped }) => !skipped).map(({ section }) => section);
}

/**
 * The learning section to show for a saved selection. A selection merged into a larger row moves to that row,
 * a merged id that was unmerged moves to its first section, and a skipped selection moves to the next included row.
 */
export function selectNavigableSectionId(entries: readonly OutlineEntry[], sectionId: string | null): string | null {
  const firstIncluded = entries.find(({ skipped }) => !skipped)?.section.id ?? null;
  if (sectionId === null) return firstIncluded;
  const mergedRange = MERGED_ID.exec(sectionId);
  const index = entries.findIndex((entry) => entry.section.id === sectionId || entry.memberIds.includes(sectionId)
    || (mergedRange !== null && entry.section.order <= Number(mergedRange[1]) && Number(mergedRange[1]) <= lastOrder(entry)));
  if (index < 0) return firstIncluded;
  return entries.slice(index).find(({ skipped }) => !skipped)?.section.id ?? firstIncluded;
}

function lastOrder(entry: OutlineEntry): number {
  const range = MERGED_ID.exec(entry.section.id);
  return range ? Number(range[2]) : entry.section.order;
}

/**
 * Resolves a learning-section id against the saved sections: a saved section, or a `merged-<first>-<last>` run
 * of two or more consecutive saved sections. Returns null for anything else.
 */
export function resolveLearningSection(sections: readonly OutlineSourceSection[], sectionId: string): LearningSection | null {
  const members = learningSectionMembers(sections, sectionId);
  return members ? mergeMembers(members) : null;
}

/** The saved sections that make up a learning-section id, in reading order, or null when it resolves to none. */
export function learningSectionMembers(sections: readonly OutlineSourceSection[], sectionId: string): OutlineSourceSection[] | null {
  const saved = sections.find(({ id }) => id === sectionId);
  if (saved) return [saved];
  const range = MERGED_ID.exec(sectionId);
  if (!range) return null;
  const first = Number(range[1]);
  const last = Number(range[2]);
  if (first >= last) return null;
  const members = byOrder(sections).filter(({ order }) => order >= first && order <= last);
  if (members.length < 2 || members[0].order !== first || members[members.length - 1].order !== last) return null;
  return members;
}

/** True when an outline only names this paper's saved sections. */
export function outlineMatchesSections(outline: SectionOutline, sections: readonly OutlineSourceSection[]): boolean {
  const ids = new Set(sections.map(({ id }) => id));
  return [...outline.skipped, ...outline.mergedWithPrevious].every((id) => ids.has(id));
}

/** Skips or includes a row. The last included row cannot be skipped, so there is always something to learn. */
export function setOutlineEntrySkipped(sections: readonly OutlineSourceSection[], outline: SectionOutline | undefined, entryId: string, skip: boolean): SectionOutline {
  const state = outlineOrLegacy(outline);
  const entries = buildSectionOutline(sections, state);
  const entry = entries.find(({ section }) => section.id === entryId);
  if (!entry || entry.skipped === skip) return state;
  if (skip && navigableSections(entries).length <= 1) return state;
  const skipped = new Set(state.skipped);
  for (const id of entry.memberIds) { if (skip) skipped.add(id); else skipped.delete(id); }
  return { ...state, skipped: sortedIds(sections, skipped) };
}

/** True when a row can join the row before it: both must be included. */
export function canMergeIntoPrevious(entries: readonly OutlineEntry[], index: number): boolean {
  return index > 0 && index < entries.length && !entries[index].skipped && !entries[index - 1].skipped;
}

/** Joins a row onto the row before it. */
export function mergeOutlineEntryIntoPrevious(sections: readonly OutlineSourceSection[], outline: SectionOutline | undefined, entryId: string): SectionOutline {
  const state = outlineOrLegacy(outline);
  const entries = buildSectionOutline(sections, state);
  const index = entries.findIndex(({ section }) => section.id === entryId);
  if (!canMergeIntoPrevious(entries, index)) return state;
  return { ...state, mergedWithPrevious: sortedIds(sections, [...state.mergedWithPrevious, entries[index].memberIds[0]]) };
}

/** Splits a merged row back into its saved sections, which keep the row's skip state. */
export function unmergeOutlineEntry(sections: readonly OutlineSourceSection[], outline: SectionOutline | undefined, entryId: string): SectionOutline {
  const state = outlineOrLegacy(outline);
  const entry = buildSectionOutline(sections, state).find(({ section }) => section.id === entryId);
  if (!entry?.merged) return state;
  const members = new Set(entry.memberIds);
  const skipped = new Set(state.skipped);
  for (const id of entry.memberIds) { if (entry.skipped) skipped.add(id); else skipped.delete(id); }
  return { ...state, skipped: sortedIds(sections, skipped), mergedWithPrevious: state.mergedWithPrevious.filter((id) => !members.has(id)) };
}

export function markOutlineReviewed(outline: SectionOutline | undefined): SectionOutline {
  return { ...outlineOrLegacy(outline), reviewed: true };
}

/** Approximate reading length for the outline. */
export function approximateLength(content: string): { words: number; minutes: number } {
  const words = content.split(/\s+/).filter(Boolean).length;
  return { words, minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE)) };
}

/**
 * Deterministic check for a sectioning that probably missed headings: a long paper with very few sections,
 * or one section holding most of the text. Short papers are never flagged.
 */
export function detectBadSplit(sections: readonly OutlineSourceSection[]): BadSplitWarning | null {
  const totalCharacters = sections.reduce((sum, { content }) => sum + content.length, 0);
  if (totalCharacters < LONG_PAPER_CHARACTERS || sections.length === 0) return null;
  const largest = sections.reduce((max, section) => section.content.length > max.content.length ? section : max);
  const largestShare = largest.content.length / totalCharacters;
  const totalWords = sections.reduce((sum, { content }) => sum + approximateLength(content).words, 0);
  const base = { sectionCount: sections.length, totalCharacters, totalWords, largestTitle: largest.title, largestShare };
  if (sections.length < MIN_SECTIONS_FOR_LONG_PAPER) return { reason: "few-sections", ...base };
  if (largestShare >= DOMINANT_SECTION_SHARE) return { reason: "dominant-section", ...base };
  return null;
}

/** Plain-language explanation of a bad-split warning for the outline. */
export function badSplitMessage(warning: BadSplitWarning): string {
  return warning.reason === "few-sections"
    ? `This paper was split into only ${warning.sectionCount} section${warning.sectionCount === 1 ? "" : "s"} for about ${warning.totalWords.toLocaleString("en-US")} words, so some headings were probably missed.`
    : `“${warning.largestTitle}” holds ${Math.round(warning.largestShare * 100)}% of the paper’s text, so some headings were probably missed.`;
}
