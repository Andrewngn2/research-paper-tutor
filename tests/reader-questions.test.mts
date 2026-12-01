import assert from "node:assert/strict";
import test from "node:test";
import {
  InvalidReaderAnswerError, MAX_READER_HISTORY, READER_ANSWER_OUTPUT_SCHEMA, READER_PROMPT, ReaderQuestionRequestSchema,
  appendReaderQuestion, parseReaderAnswer, selectionInSection, type ReaderQuestionEntry,
} from "../src/lib/reader-questions.ts";
import { SectionProgressSchema, emptySectionProgress } from "../src/lib/paper-workspaces.ts";

const section = "Recurrent models factor computation along symbol positions. This inherently sequential nature precludes parallelization within training examples, which becomes critical at longer sequence lengths.";
const quote = "This inherently sequential nature precludes parallelization within training examples";
const good = { answer: "Recurrent models must process positions one at a time.", paperEvidence: [{ quote, explanation: "It names the sequential limit." }], background: null, notInSection: false };
const entry = (n: number): ReaderQuestionEntry => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, askedAt: new Date(2026, 0, 1, 0, n).toISOString(),
  question: `Question ${n}?`, selection: null, context: null, answer: parseReaderAnswer(JSON.stringify(good), section),
});

test("selectionInSection normalizes whitespace and case", () => {
  assert.equal(selectionInSection("sequential nature precludes", section), true);
  assert.equal(selectionInSection("sequential\n nature  precludes", section), true);
  assert.equal(selectionInSection("SEQUENTIAL Nature", section), true);
  assert.equal(selectionInSection("not in the paper", section), false);
  assert.equal(selectionInSection("   ", section), false);
  assert.equal(selectionInSection("", section), false);
});

test("parseReaderAnswer drops invented quotes and keeps verbatim ones", () => {
  const raw = JSON.stringify({ ...good, paperEvidence: [...good.paperEvidence, { quote: "This sentence was never written in the paper.", explanation: "Invented." }] });
  assert.equal(parseReaderAnswer(raw, section).paperEvidence.length, 1);
});

test("parseReaderAnswer rejects ungrounded answers", () => {
  const raw = JSON.stringify({ ...good, paperEvidence: [{ quote: "This sentence was never written in the paper.", explanation: "Invented." }] });
  assert.throws(() => parseReaderAnswer(raw, section), InvalidReaderAnswerError);
});

test("parseReaderAnswer accepts notInSection answers", () => {
  const parsed = parseReaderAnswer(JSON.stringify({ answer: "This section doesn't say.", notInSection: true, paperEvidence: [], background: "General background." }), section);
  assert.equal(parsed.notInSection, true);
});

test("parseReaderAnswer wraps malformed, extra-key and oversize answers", () => {
  assert.throws(() => parseReaderAnswer("{not json", section), InvalidReaderAnswerError);
  assert.throws(() => parseReaderAnswer(JSON.stringify({ ...good, extra: 1 }), section), InvalidReaderAnswerError);
  assert.throws(() => parseReaderAnswer(JSON.stringify({ ...good, answer: "a".repeat(1201) }), section), InvalidReaderAnswerError);
});

test("request schema enforces limits", () => {
  const base = { paperId: "p", sectionId: "s", question: "What?", selection: null, context: null };
  assert.equal(ReaderQuestionRequestSchema.safeParse(base).success, true);
  assert.equal(ReaderQuestionRequestSchema.safeParse({ ...base, question: "q".repeat(501) }).success, false);
  assert.equal(ReaderQuestionRequestSchema.safeParse({ ...base, selection: "s".repeat(1501) }).success, false);
  assert.equal(ReaderQuestionRequestSchema.safeParse({ ...base, extra: 1 }).success, false);
});

test("appendReaderQuestion caps history, newest first", () => {
  const history = Array.from({ length: MAX_READER_HISTORY }, (_, i) => entry(i));
  const next = appendReaderQuestion(history, entry(99));
  assert.equal(next.length, 20);
  assert.equal(next[0].id, entry(99).id);
  assert.equal(next.some((e) => e.id === entry(19).id), false);
  assert.deepEqual(appendReaderQuestion(undefined, entry(1)), [entry(1)]);
});

test("section progress stores optional reader history", () => {
  assert.equal(SectionProgressSchema.parse(emptySectionProgress()).readerQuestions, undefined);
  const two = { ...emptySectionProgress(), readerQuestions: [entry(1), entry(2)] };
  assert.deepEqual(SectionProgressSchema.parse(JSON.parse(JSON.stringify(two))).readerQuestions, two.readerQuestions);
  assert.equal(SectionProgressSchema.safeParse({ ...emptySectionProgress(), readerQuestions: Array.from({ length: 21 }, (_, i) => entry(i)) }).success, false);
});

test("provider schema and prompt exist", () => {
  assert.equal(typeof READER_ANSWER_OUTPUT_SCHEMA, "object");
  assert.match(READER_PROMPT, /notInSection/);
});

test("parseReaderAnswer keeps a quote whose whitespace differs from the section", () => {
  const spaced = "This inherently\n sequential  nature precludes parallelization within training examples";
  const parsed = parseReaderAnswer(JSON.stringify({ ...good, paperEvidence: [{ quote: spaced, explanation: "Spacing differs." }] }), section);
  assert.equal(parsed.paperEvidence.length, 1);
});

test("parseReaderAnswer drops a verbatim quote shorter than 12 normalized characters", () => {
  const raw = JSON.stringify({ ...good, notInSection: true, paperEvidence: [{ quote: "Recurrent  m", explanation: "Eleven characters once normalized." }] });
  assert.equal(parseReaderAnswer(raw, section).paperEvidence.length, 0);
});

test("the prompt keeps general knowledge out of the answer when notInSection", () => {
  assert.match(READER_PROMPT, /general knowledge goes in background, never in answer/);
});

test("parseReaderAnswer keeps a correctly copied quote from PDF-extracted text (F032)", () => {
  const pdfSection = "Recurrent models factor computation along symbol positions . This inherently sequential nature precludes paral-\nlelization within training examples.";
  const parsed = parseReaderAnswer(JSON.stringify(good), pdfSection);
  assert.equal(parsed.paperEvidence.length, 1);
});

test("T0106: a reader answer keeps LaTeX the model wrote with one backslash", () => {
  const raw = JSON.stringify({ ...good, answer: "Scale by MATH before the softmax." }).replace("MATH", "\\frac{1}{\\\\sqrt{d_{k}}}");
  assert.equal(parseReaderAnswer(raw, section).answer, `Scale by ${"\\frac{1}{\\sqrt{d_{k}}}"} before the softmax.`);
});
