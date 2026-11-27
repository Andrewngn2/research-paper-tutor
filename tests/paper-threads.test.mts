import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_LABEL_MAX, PaperThreadsSchema, THREAD_GROUP_PREVIEW, chatLabel, lessonLinkTarget, lessonQuestionHref, lessonQuestionThreads, newestAfterRequestedFailure, requestedConversationFor, researchChatHref, researchPaperHref } from "../src/lib/paper-threads.ts";
import { buildSectionOutline, mergeOutlineEntryIntoPrevious, setOutlineEntrySkipped } from "../src/lib/section-outline.ts";
import type { WorkspaceProgress } from "../src/lib/paper-workspaces.ts";
import type { ReaderQuestionEntry } from "../src/lib/reader-questions.ts";

const sections = [
  { id: "s1", title: "Intro", order: 0, content: "a" },
  { id: "s2", title: "Iso-\\mu/T entropy", order: 1, content: "b" },
  { id: "s3", title: "Method", order: 2, content: "c" },
  { id: "s4", title: "Results", order: 3, content: "d" },
];

type SectionProgress = WorkspaceProgress["sections"][string];

function entry(n: number, askedAt: string, question: string): ReaderQuestionEntry {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, askedAt, question, selection: null, context: null,
    answer: { answer: "a", paperEvidence: [], background: null, notInSection: false },
  };
}

function progress(bySection: Record<string, ReaderQuestionEntry[]>, outline?: WorkspaceProgress["outline"]): WorkspaceProgress {
  const sectionsProgress = Object.fromEntries(Object.entries(bySection).map(([id, readerQuestions]): [string, SectionProgress] => [id, {
    readerQuestions, stage: "PREVIEW", questionIndex: 0, activeView: "guide", guideId: null, questionSetId: null, answers: {},
  }]));
  return { sectionId: null, pdfPage: 1, sections: sectionsProgress, outline };
}

test("lists lesson questions newest first with plain section titles", () => {
  const threads = lessonQuestionThreads(sections, progress({
    s1: [entry(1, "2026-11-01T10:00:00.000Z", "old?")],
    s2: [entry(2, "2026-11-03T10:00:00.000Z", "newest?"), entry(3, "2026-11-02T10:00:00.000Z", "middle?")],
  }));
  assert.deepEqual(threads.map((t) => t.question), ["newest?", "middle?", "old?"]);
  assert.equal(threads[0].sectionTitle, "Iso-μ/T entropy");
  assert.equal(threads[0].sectionId, "s2");
  assert.ok(threads.every((t) => t.linkable));
});

test("marks questions under skipped or merged-away sections as not linkable", () => {
  const skipped = setOutlineEntrySkipped(sections, undefined, "s1", true);
  const merged = mergeOutlineEntryIntoPrevious(sections, skipped, "s4");
  const threads = lessonQuestionThreads(sections, progress({
    s1: [entry(1, "2026-11-01T10:00:00.000Z", "skipped?")],
    s2: [entry(2, "2026-11-02T10:00:00.000Z", "navigable?")],
    s4: [entry(3, "2026-11-03T10:00:00.000Z", "merged away?")],
    gone: [entry(4, "2026-11-04T10:00:00.000Z", "unknown?")],
  }, merged));
  const byQuestion = Object.fromEntries(threads.map((t) => [t.question, t]));
  assert.equal(byQuestion["skipped?"].linkable, false);
  assert.equal(byQuestion["merged away?"].linkable, false);
  assert.equal(byQuestion["unknown?"].linkable, false);
  assert.equal(byQuestion["unknown?"].sectionTitle, "gone");
  assert.equal(byQuestion["navigable?"].linkable, true);
});

test("a question saved under a merged row is linkable and shows the row title", () => {
  const merged = mergeOutlineEntryIntoPrevious(sections, undefined, "s3");
  const rowId = buildSectionOutline(sections, merged).find(({ merged: m }) => m)!.section.id;
  const [thread] = lessonQuestionThreads(sections, progress({ [rowId]: [entry(1, "2026-11-01T10:00:00.000Z", "q?")] }, merged));
  assert.equal(thread.linkable, true);
  assert.equal(thread.sectionTitle, "Iso-μ/T entropy + Method");
});

test("chat labels prefer the title and shorten long questions at a word boundary", () => {
  assert.equal(chatLabel("Named chat", "q"), "Named chat");
  assert.equal(chatLabel(null, "Short question?"), "Short question?");
  const words = "word ".repeat(24).trim();
  assert.equal(words.length, 119);
  const label = chatLabel(null, words);
  assert.ok(label.endsWith("…"));
  assert.ok(label.length <= CHAT_LABEL_MAX + 1);
  assert.equal(label.slice(0, -1), label.slice(0, -1).trimEnd());
  assert.ok(words.startsWith(label.slice(0, -1)));
  assert.ok(words[label.length - 1] === " ");
  assert.equal(chatLabel(null, "x".repeat(85)), `${"x".repeat(80)}…`);
  assert.equal(THREAD_GROUP_PREVIEW, 5);
});

test("hrefs encode their ids and the schema is strict", () => {
  assert.equal(researchChatHref("pv 1", "c/1"), "/dashboard/research/pv%201?conversation=c%2F1");
  assert.equal(researchPaperHref("pv 1"), "/dashboard/research/pv%201");
  assert.equal(lessonQuestionHref("p/1", "s 2", "q1"), "/dashboard/papers/p%2F1/units/s%202?question=q1");
  assert.throws(() => PaperThreadsSchema.parse({ lessonQuestions: [], research: null, extra: 1 }));
  assert.deepEqual(PaperThreadsSchema.parse({ lessonQuestions: [], research: null }), { lessonQuestions: [], research: null });
});

test("a requested conversation applies only when it includes this paper version", () => {
  const detail = { conversation: { id: "c1", paperVersionIds: ["pv1", "pv2"] } };
  assert.equal(requestedConversationFor(detail, "pv1"), "c1");
  assert.equal(requestedConversationFor(detail, "pv9"), null);
  assert.equal(requestedConversationFor(null, "pv1"), null);
});

test("only a missing requested conversation falls back to the newest chat", () => {
  assert.equal(newestAfterRequestedFailure(404), true);
  for (const status of [0, 400, 401, 403, 429, 500, 503]) assert.equal(newestAfterRequestedFailure(status), false);
});

test("a lesson link targets a navigable section and only a question held there", () => {
  const held = entry(1, "2026-11-01T10:00:00.000Z", "q?");
  const saved = progress({ s2: [held] });
  const link = (query: string) => lessonLinkTarget(null, new URLSearchParams(query), sections, saved);
  assert.deepEqual(link(`section=s2&question=${held.id}`), { sectionId: "s2", questionId: held.id });
  assert.deepEqual(link("section=s2&question=unknown"), { sectionId: "s2", questionId: null });
  assert.deepEqual(link(`section=s3&question=${held.id}`), { sectionId: "s3", questionId: null });
  assert.deepEqual(link("section=s2"), { sectionId: "s2", questionId: null });
});

test("a lesson link to a skipped, unknown or missing section targets nothing", () => {
  const held = entry(1, "2026-11-01T10:00:00.000Z", "q?");
  const skipped = progress({ s1: [held] }, setOutlineEntrySkipped(sections, undefined, "s1", true));
  assert.equal(lessonLinkTarget(null, new URLSearchParams(`section=s1&question=${held.id}`), sections, skipped), null);
  assert.equal(lessonLinkTarget(null, new URLSearchParams("section=gone"), sections, skipped), null);
  assert.equal(lessonLinkTarget(null, new URLSearchParams(`question=${held.id}`), sections, skipped), null);
  assert.equal(lessonLinkTarget(null, new URLSearchParams(""), sections, skipped), null);
  assert.equal(lessonLinkTarget("s1", new URLSearchParams(`question=${held.id}`), sections, skipped), null);
});

test("a unit path section is used instead of ?section= and still holds only its own questions", () => {
  const held = entry(1, "2026-11-01T10:00:00.000Z", "q?");
  const saved = progress({ s2: [held] });
  assert.deepEqual(lessonLinkTarget("s2", new URLSearchParams(`question=${held.id}`), sections, saved), { sectionId: "s2", questionId: held.id });
  assert.deepEqual(lessonLinkTarget("s3", new URLSearchParams(`question=${held.id}`), sections, saved), { sectionId: "s3", questionId: null });
  assert.deepEqual(lessonLinkTarget("s2", new URLSearchParams("section=s3"), sections, saved), { sectionId: "s2", questionId: null });
});

test("lessonQuestionHref builds the unit route", () => {
  assert.equal(lessonQuestionHref("p 1", "s1", "q1"), "/dashboard/papers/p%201/units/s1?question=q1");
});
