import { attemptGradeOfRecord, type SavedAttempt } from "./attempts.ts";
import type { SectionGuide } from "./guides.ts";
import type { ReaderQuestionEntry } from "./reader-questions.ts";
import { buildSectionOutline, navigableSections, resolveLearningSection, type OutlineSourceSection } from "./section-outline.ts";
import {
  SYNTHESIS_PARTS, SYNTHESIS_PROMPTS, isCheckpointComplete, synthesisGradeOfRecord, synthesisScore,
  type SynthesisGrade, type SynthesisPart, type SynthesisProgress,
} from "./synthesis.ts";
import { recheckStatus } from "./synthesis-recheck.ts";
import type { WorkspaceProgress } from "./paper-workspaces.ts";

// The personal paper summary (T0035): a read-only view of saved progress, attempts and lessons. No AI calls.
// The page and "Copy as Markdown" both render the same PaperSummaryModel, so they always show the same content.

/** A saved lesson as the summary sees it while loading it from the generation cache. */
export type GuideLookup = { status: "ready"; guide: SectionGuide } | { status: "loading" } | { status: "error" };

export type KeyTerm = { term: string; definition: string };

export type SectionKeyTerms = {
  sectionId: string;
  sectionTitle: string;
  /** "no-lesson" means the learner never opened a lesson for this section. */
  status: "ready" | "no-lesson" | "loading" | "error";
  terms: KeyTerm[];
};

export type WeakSpot = { concept: string; sectionTitle: string; question: string; answeredAt: string };

/** `checkpointAnswers` counts this paper's saved checkpoint answers, so "no weak spots" and "nothing answered" differ. */
export type WeakSpots = { status: "ready"; items: WeakSpot[]; checkpointAnswers: number } | { status: "loading" } | { status: "error" };

export type SectionReaderQuestions = {
  sectionId: string;
  sectionTitle: string;
  /** False when the section is now skipped, or was merged or unmerged after the questions were asked. */
  included: boolean;
  /** Oldest first, in the order the learner asked them. */
  questions: ReaderQuestionEntry[];
};

export type SynthesisPartSummary = {
  part: SynthesisPart;
  label: string;
  prompt: string;
  /** The answer the grade judged, or the ungraded draft; null when nothing was written. */
  answer: string | null;
  grade: SynthesisGrade | null;
  gradedAt: string | null;
  /** True when the learner edited the answer after it was graded; the grade shown is for the earlier answer. */
  editedSinceGrading: boolean;
};

export type SynthesisSummary = {
  status: "not-started" | "in-progress" | "complete";
  startedEarly: boolean;
  completedAt: string | null;
  score: { score: number; maxScore: number; graded: number };
  /**
   * True while a delayed re-check (T0036) is due or postponed. The earlier answers and feedback stay hidden until the
   * learner answers or dismisses it, so `parts` is empty and neither the page nor the Markdown copy can show them.
   */
  hiddenForRecheck: boolean;
  parts: SynthesisPartSummary[];
};

export type PaperSummaryModel = {
  title: string;
  checkpoints: { completed: number; total: number };
  synthesis: SynthesisSummary;
  keyTerms: SectionKeyTerms[];
  weakSpots: WeakSpots;
  readerQuestions: SectionReaderQuestions[];
};

export type PaperSummaryInput = {
  title: string;
  sections: readonly OutlineSourceSection[];
  progress: WorkspaceProgress;
  /** Saved lessons keyed by guide (artifact) id. A missing id is still loading. */
  guides: Readonly<Record<string, GuideLookup>>;
  /** Every saved attempt available to the page; only this paper's are used. */
  attempts: WeakSpotsSource;
  paperId: string;
  /** The clock used to tell whether a re-check is waiting. */
  now: Date;
};

export type WeakSpotsSource = { status: "ready"; attempts: readonly SavedAttempt[] } | { status: "loading" } | { status: "error" };

const conceptKey = (concept: string) => concept.trim().toLocaleLowerCase();

/** The terms a lesson teaches: the beginner lesson's vocabulary, or a legacy guide's terminology. */
export function lessonKeyTerms(guide: SectionGuide): KeyTerm[] {
  if (guide.beginner) return [...guide.beginner.essentialTerms, ...guide.beginner.moreTerms].map(({ term, definition }) => ({ term, definition }));
  return guide.terminology.map(({ term, meaning }) => ({ term, definition: meaning }));
}

/**
 * Key terms from the lesson saved for every included (not skipped) section, in reading order. A term already listed
 * for an earlier section is not repeated.
 */
export function selectKeyTerms(
  includedSections: readonly { id: string; title: string }[],
  progressSections: WorkspaceProgress["sections"],
  guides: Readonly<Record<string, GuideLookup>>,
): SectionKeyTerms[] {
  const seen = new Set<string>();
  return includedSections.map(({ id, title }) => {
    const guideId = progressSections[id]?.guideId ?? null;
    const base = { sectionId: id, sectionTitle: title };
    if (guideId === null) return { ...base, status: "no-lesson", terms: [] };
    const lookup = guides[guideId] ?? { status: "loading" };
    if (lookup.status !== "ready") return { ...base, status: lookup.status, terms: [] };
    const terms = lessonKeyTerms(lookup.guide).filter(({ term }) => {
      const key = conceptKey(term);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { ...base, status: "ready", terms };
  });
}

/**
 * Checkpoint concepts whose latest result for this paper was missing (answered incorrectly), newest first.
 * Matches the Results page: a concept answered well in a later attempt is no longer a weak spot.
 */
export function selectWeakSpots(attempts: readonly SavedAttempt[], paperId: string): WeakSpot[] {
  const newestFirst = attempts
    .filter((attempt) => attempt.paper.id === paperId)
    .toSorted((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
  const settled = new Set<string>();
  const weak: WeakSpot[] = [];
  for (const attempt of newestFirst) {
    // A challenged attempt counts with its re-grade, the score of record (T0033), as on the Results page.
    const grade = attemptGradeOfRecord(attempt);
    for (const concept of grade.correctConcepts) settled.add(conceptKey(concept));
    for (const concept of grade.missingConcepts) {
      const key = conceptKey(concept);
      if (!key || settled.has(key)) continue;
      settled.add(key);
      weak.push({ concept: concept.trim(), sectionTitle: attempt.section.title, question: attempt.question, answeredAt: attempt.createdAt });
    }
  }
  return weak;
}

/** Every reader question saved for this paper, grouped by section in reading order, oldest question first. */
export function selectReaderQuestions(
  sections: readonly OutlineSourceSection[],
  progress: Pick<WorkspaceProgress, "sections" | "outline">,
): SectionReaderQuestions[] {
  const includedIds = new Set(navigableSections(buildSectionOutline(sections, progress.outline)).map(({ id }) => id));
  return Object.entries(progress.sections)
    .flatMap(([sectionId, section]) => {
      const learning = resolveLearningSection(sections, sectionId);
      const history = section.readerQuestions ?? [];
      if (!learning || history.length === 0) return [];
      const questions = history.toSorted((left, right) => Date.parse(left.askedAt) - Date.parse(right.askedAt) || left.id.localeCompare(right.id));
      return [{ order: learning.order, entry: { sectionId, sectionTitle: learning.title, included: includedIds.has(sectionId), questions } }];
    })
    .sort((left, right) => left.order - right.order || left.entry.sectionId.localeCompare(right.entry.sectionId))
    .map(({ entry }) => entry);
}

export function summarizeSynthesis(synthesis: SynthesisProgress | undefined, now: Date): SynthesisSummary {
  const parts = SYNTHESIS_PARTS.map((part): SynthesisPartSummary => {
    const saved = synthesis?.answers[part];
    // A completed challenge's re-grade is the score of record (T0033).
    const grade = synthesisGradeOfRecord(saved);
    const draft = saved?.draft.trim() ? saved.draft : null;
    return {
      part,
      ...SYNTHESIS_PROMPTS[part],
      answer: grade && saved?.gradedAnswer ? saved.gradedAnswer : draft,
      grade,
      gradedAt: grade ? saved?.gradedAt ?? null : null,
      editedSinceGrading: grade !== null && saved?.gradedAnswer !== saved?.draft,
    };
  });
  const started = synthesis !== undefined && (synthesis.startedAt !== null || parts.some(({ answer }) => answer !== null));
  const recheck = recheckStatus(synthesis, now).kind;
  const hiddenForRecheck = recheck === "due" || recheck === "postponed";
  return {
    status: synthesis?.completedAt ? "complete" : started ? "in-progress" : "not-started",
    startedEarly: synthesis?.startedEarly ?? false,
    completedAt: synthesis?.completedAt ?? null,
    score: synthesisScore(synthesis),
    hiddenForRecheck,
    parts: hiddenForRecheck ? [] : parts,
  };
}

export function buildPaperSummary({ title, sections, progress, guides, attempts, paperId, now }: PaperSummaryInput): PaperSummaryModel {
  const included = navigableSections(buildSectionOutline(sections, progress.outline));
  return {
    title,
    checkpoints: { completed: included.filter(({ id }) => isCheckpointComplete(progress.sections[id]?.stage)).length, total: included.length },
    synthesis: summarizeSynthesis(progress.synthesis, now),
    keyTerms: selectKeyTerms(included, progress.sections, guides),
    weakSpots: attempts.status === "ready"
      ? { status: "ready", items: selectWeakSpots(attempts.attempts, paperId), checkpointAnswers: attempts.attempts.filter((attempt) => attempt.paper.id === paperId).length }
      : attempts,
    readerQuestions: selectReaderQuestions(sections, progress),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Markdown

/** Empty-state and label text shared by the page and the Markdown copy. */
export const SUMMARY_TEXT = {
  synthesisNotStarted: "You haven't started the synthesis yet.",
  hiddenForRecheck: "A re-check is waiting for this paper, so your earlier synthesis answers are hidden. Answer or dismiss it in the paper's Synthesis panel to see them again.",
  partNotAnswered: "Not answered yet.",
  partNotGraded: "Not graded yet.",
  editedSinceGrading: "You edited this answer after it was graded. The grade is for the answer shown.",
  generalKnowledge: "General knowledge, not from the paper",
  noKeyTermsAtAll: "No key terms yet. Open a section's lesson to collect its terms.",
  noLesson: "No lesson opened yet.",
  lessonLoading: "Loading this lesson…",
  lessonError: "This lesson could not be loaded.",
  noTermsInLesson: "No new key terms in this lesson.",
  noWeakSpots: "No weak spots. Every checkpoint concept's latest result was correct.",
  noCheckpointAnswers: "No checkpoint answers saved yet.",
  weakSpotsLoading: "Loading checkpoint results…",
  weakSpotsError: "Checkpoint results could not be loaded.",
  noReaderQuestions: "You haven't asked any questions about this paper yet.",
  notInOutline: "not in your current outline",
  background: "Background, not from the paper",
} as const;

export type SummaryDateFormatter = (iso: string) => string;
const isoDay: SummaryDateFormatter = (iso) => iso.slice(0, 10);

/** One line of Markdown text: whitespace collapsed and inline syntax escaped so learner or model text stays literal. */
export function markdownInline(text: string): string {
  return text.replace(/\s+/gu, " ").trim().replace(/[\\`*_[\]<>|]/gu, (character) => `\\${character}`);
}

/** A Markdown blockquote; every line is quoted and escaped. */
function markdownQuote(text: string): string {
  return text.trim().split(/\r?\n/u).map((line) => line.trim() ? `> ${markdownInline(line)}` : ">").join("\n");
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function synthesisStatusLine(synthesis: SynthesisSummary, formatDate: SummaryDateFormatter = isoDay): string {
  const { score, completedAt, startedEarly, status } = synthesis;
  const parts = [
    status === "complete" && completedAt ? `Completed ${formatDate(completedAt)}` : `${score.graded} of ${SYNTHESIS_PARTS.length} parts graded`,
    score.graded > 0 ? `${score.score} / ${score.maxScore} points` : null,
    startedEarly ? "Started early" : null,
  ];
  return parts.filter((part) => part !== null).join(" · ");
}

function synthesisPartMarkdown(part: SynthesisPartSummary, formatDate: SummaryDateFormatter): string[] {
  const lines = [`### ${markdownInline(part.label)}`, "", `*${markdownInline(part.prompt)}*`, ""];
  if (part.answer === null) return [...lines, `_${SUMMARY_TEXT.partNotAnswered}_`, ""];
  lines.push(markdownQuote(part.answer), "");
  const { grade } = part;
  if (!grade) return [...lines, `_${SUMMARY_TEXT.partNotGraded}_`, ""];
  lines.push(`**Grade:** ${grade.score} / ${grade.maxScore}${part.gradedAt ? ` (graded ${formatDate(part.gradedAt)})` : ""}`, "");
  if (part.editedSinceGrading) lines.push(`_${SUMMARY_TEXT.editedSinceGrading}_`, "");
  lines.push(`**Feedback:** ${markdownInline(grade.feedback)}`, "");
  if (grade.missingPoints.length) lines.push("**Still missing:**", "", ...grade.missingPoints.map((point) => `- ${markdownInline(point)}`), "");
  if (grade.misconceptions.length) lines.push("**Check this:**", "", ...grade.misconceptions.map((point) => `- ${markdownInline(point)}`), "");
  if (grade.supportingQuotes.length) {
    lines.push("**From the paper:**", "");
    for (const quote of grade.supportingQuotes) {
      lines.push(markdownQuote(`“${quote.quote}”`), `> — ${markdownInline(quote.source.title)}${quote.explanation.trim() ? `: ${markdownInline(quote.explanation)}` : ""}`, "");
    }
  }
  if (grade.generalKnowledge) lines.push(`**${SUMMARY_TEXT.generalKnowledge}:** ${markdownInline(grade.generalKnowledge)}`, "");
  return lines;
}

function keyTermsMarkdown(keyTerms: readonly SectionKeyTerms[]): string[] {
  if (keyTerms.every(({ status }) => status === "no-lesson")) return [`_${SUMMARY_TEXT.noKeyTermsAtAll}_`, ""];
  return keyTerms.flatMap(({ sectionTitle, status, terms }) => {
    const heading = [`### ${markdownInline(sectionTitle)}`, ""];
    if (status === "no-lesson") return [...heading, `_${SUMMARY_TEXT.noLesson}_`, ""];
    if (status === "loading") return [...heading, `_${SUMMARY_TEXT.lessonLoading}_`, ""];
    if (status === "error") return [...heading, `_${SUMMARY_TEXT.lessonError}_`, ""];
    if (terms.length === 0) return [...heading, `_${SUMMARY_TEXT.noTermsInLesson}_`, ""];
    return [...heading, ...terms.map(({ term, definition }) => `- **${markdownInline(term)}**: ${markdownInline(definition)}`), ""];
  });
}

/** The message shown instead of the weak-spot list, or null when there are weak spots to list. */
export function weakSpotsEmptyText(weakSpots: WeakSpots): string | null {
  if (weakSpots.status === "loading") return SUMMARY_TEXT.weakSpotsLoading;
  if (weakSpots.status === "error") return SUMMARY_TEXT.weakSpotsError;
  if (weakSpots.items.length > 0) return null;
  return weakSpots.checkpointAnswers > 0 ? SUMMARY_TEXT.noWeakSpots : SUMMARY_TEXT.noCheckpointAnswers;
}

function weakSpotsMarkdown(weakSpots: WeakSpots, formatDate: SummaryDateFormatter): string[] {
  const empty = weakSpotsEmptyText(weakSpots);
  if (empty !== null || weakSpots.status !== "ready") return [`_${empty}_`, ""];
  return [
    ...weakSpots.items.map(({ concept, sectionTitle, question, answeredAt }) => `- **${markdownInline(concept)}** — ${markdownInline(sectionTitle)}, ${formatDate(answeredAt)}. Question: ${markdownInline(question)}`),
    "",
  ];
}

function readerQuestionsMarkdown(groups: readonly SectionReaderQuestions[], formatDate: SummaryDateFormatter): string[] {
  if (groups.length === 0) return [`_${SUMMARY_TEXT.noReaderQuestions}_`, ""];
  return groups.flatMap(({ sectionTitle, included, questions }) => [
    `### ${markdownInline(sectionTitle)}${included ? "" : ` (${SUMMARY_TEXT.notInOutline})`}`,
    "",
    ...questions.flatMap((entry) => {
      const lines = [`**Q (${formatDate(entry.askedAt)}):** ${markdownInline(entry.question)}`, ""];
      if (entry.selection) lines.push(`Highlighted: “${markdownInline(entry.selection)}”`, "");
      else if (entry.context) lines.push(`Context: ${markdownInline(entry.context.label)}`, "");
      lines.push(`**A:** ${markdownInline(entry.answer.answer)}`, "");
      for (const evidence of entry.answer.paperEvidence) {
        lines.push(markdownQuote(`“${evidence.quote}”`), ...(evidence.explanation.trim() ? [`> — ${markdownInline(evidence.explanation)}`] : []), "");
      }
      if (entry.answer.background) lines.push(`**${SUMMARY_TEXT.background}:** ${markdownInline(entry.answer.background)}`, "");
      return lines;
    }),
  ]);
}

/** The whole summary as Markdown: the same sections, in the same order, as the page. */
export function paperSummaryMarkdown(model: PaperSummaryModel, formatDate: SummaryDateFormatter = isoDay): string {
  const { synthesis } = model;
  const lines = [
    `# ${markdownInline(model.title)}`,
    "",
    `Your paper summary · ${model.checkpoints.completed} of ${plural(model.checkpoints.total, "section")} with a completed checkpoint`,
    "",
    "## Synthesis",
    "",
  ];
  if (synthesis.status === "not-started") lines.push(`_${SUMMARY_TEXT.synthesisNotStarted}_`, "");
  else if (synthesis.hiddenForRecheck) lines.push(synthesisStatusLine(synthesis, formatDate), "", `_${SUMMARY_TEXT.hiddenForRecheck}_`, "");
  else lines.push(synthesisStatusLine(synthesis, formatDate), "", ...synthesis.parts.flatMap((part) => synthesisPartMarkdown(part, formatDate)));
  lines.push("## Key terms", "", ...keyTermsMarkdown(model.keyTerms));
  lines.push("## Weak spots", "", ...weakSpotsMarkdown(model.weakSpots, formatDate));
  lines.push("## Your questions", "", ...readerQuestionsMarkdown(model.readerQuestions, formatDate));
  return `${lines.join("\n").replace(/\n{3,}/gu, "\n\n").trimEnd()}\n`;
}
