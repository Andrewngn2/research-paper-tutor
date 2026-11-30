import { z } from "zod";
import { plainTitle } from "./math-segments.ts";
import type { WorkspaceProgress } from "./paper-workspaces.ts";
import { buildSectionOutline, navigableSections, type OutlineSourceSection } from "./section-outline.ts";
import { unitHref } from "./workspace-routes.ts";

/** Questions shown per group in the sidebar before "Show all". */
export const THREAD_GROUP_PREVIEW = 5;
/** Longest chat label, not counting the ellipsis. */
export const CHAT_LABEL_MAX = 80;

export const LessonQuestionThreadSchema = z.object({
  sectionId: z.string(),
  sectionTitle: z.string(),
  questionId: z.string(),
  question: z.string(),
  askedAt: z.string(),
  /** False when the section is skipped or no longer a lesson row, so the question cannot be opened in place. */
  linkable: z.boolean(),
}).strict();
export type LessonQuestionThread = z.infer<typeof LessonQuestionThreadSchema>;

export const ResearchChatThreadSchema = z.object({
  conversationId: z.string(),
  label: z.string(),
  updatedAt: z.string(),
}).strict();
export type ResearchChatThread = z.infer<typeof ResearchChatThreadSchema>;

export const PaperThreadsSchema = z.object({
  lessonQuestions: z.array(LessonQuestionThreadSchema),
  research: z.object({ paperVersionId: z.string(), chats: z.array(ResearchChatThreadSchema) }).strict().nullable(),
}).strict();
export type PaperThreads = z.infer<typeof PaperThreadsSchema>;

/** Every saved reader question across a paper's sections, newest first. */
export function lessonQuestionThreads(sections: readonly OutlineSourceSection[], progress: WorkspaceProgress): LessonQuestionThread[] {
  const rows = buildSectionOutline(sections, progress.outline);
  const navigableIds = new Set(navigableSections(rows).map(({ id }) => id));
  // Saved sections first, then outline rows, so a merged row's id resolves to the row's title.
  const titles = new Map([...sections, ...rows.map(({ section }) => section)].map(({ id, title }) => [id, plainTitle(title)]));
  const threads: LessonQuestionThread[] = [];
  for (const [sectionId, saved] of Object.entries(progress.sections)) {
    for (const entry of saved.readerQuestions ?? []) {
      threads.push({
        sectionId,
        sectionTitle: titles.get(sectionId) ?? sectionId,
        questionId: entry.id,
        question: entry.question,
        askedAt: entry.askedAt,
        linkable: navigableIds.has(sectionId),
      });
    }
  }
  return threads.sort((a, b) => b.askedAt.localeCompare(a.askedAt));
}

export type LessonLinkTarget = { sectionId: string; questionId: string | null };

/**
 * What a lesson link opens: a navigable outline row, and the question only when that row holds it. The section is the
 * unit route's `sectionId`, or the old `?section=` when none is given.
 */
export function lessonLinkTarget(pathSectionId: string | null, params: URLSearchParams, sections: readonly OutlineSourceSection[], progress: WorkspaceProgress): LessonLinkTarget | null {
  const sectionId = pathSectionId ?? params.get("section");
  if (!sectionId) return null;
  const navigable = navigableSections(buildSectionOutline(sections, progress.outline)).some(({ id }) => id === sectionId);
  if (!navigable) return null;
  const questionId = params.get("question");
  const held = questionId !== null && (progress.sections[sectionId]?.readerQuestions ?? []).some(({ id }) => id === questionId);
  return { sectionId, questionId: held ? questionId : null };
}

/** A chat's sidebar label: its title, else its first question shortened at a word boundary. */
export function chatLabel(title: string | null, firstQuestion: string): string {
  const named = title?.trim();
  if (named) return named;
  const question = firstQuestion.replace(/\s+/g, " ").trim();
  if (question.length <= CHAT_LABEL_MAX) return question;
  const head = question.slice(0, CHAT_LABEL_MAX);
  // Keep the whole head when it ends on a word; otherwise drop the cut word. One long word is cut mid-word.
  const lastSpace = head.lastIndexOf(" ");
  const cut = question[CHAT_LABEL_MAX] === " " || lastSpace <= 0 ? head : head.slice(0, lastSpace);
  return `${cut.trimEnd()}…`;
}

/** The research page with its default chat (no `?conversation=`). */
export function researchPaperHref(paperVersionId: string): string {
  return `/dashboard/research/${encodeURIComponent(paperVersionId)}`;
}

export function researchChatHref(paperVersionId: string, conversationId: string): string {
  return `${researchPaperHref(paperVersionId)}?conversation=${encodeURIComponent(conversationId)}`;
}

export function lessonQuestionHref(paperId: string, sectionId: string, questionId: string): string {
  return unitHref(paperId, sectionId, { question: questionId });
}

/** The `?conversation=` id to open, only when the fetched conversation actually includes this paper version. */
export function requestedConversationFor(detail: { conversation: { id: string; paperVersionIds: string[] } } | null, paperVersionId: string): string | null {
  return detail && detail.conversation.paperVersionIds.includes(paperVersionId) ? detail.conversation.id : null;
}

/** Whether a `?conversation=` fetch that failed with this HTTP status opens the newest chat instead: only a missing chat (404) does; any other failure is shown with "Try again". */
export function newestAfterRequestedFailure(status: number): boolean {
  return status === 404;
}
