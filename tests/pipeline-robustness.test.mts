import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { BeginnerLessonSchema, parseBeginnerLesson } from "../src/lib/beginner-lesson.ts";
import { unsuitableSectionReason } from "../src/lib/generation-cache.ts";
import { withoutTrailingCellLines } from "../src/lib/paper-display.ts";
import { validationSummary } from "../src/lib/validation-summary.ts";
import { InvalidQuestionOutputError, parseGeneratedQuestions } from "../src/lib/question-generation.ts";

// The 2026-11-30 QA failure: the Abstract says "an encoder and a decoder"; the model offered "Encoder-decoder".
const source = "The dominant sequence transduction models include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism.";
const evidence = "The best performing models also connect the encoder and decoder through an attention mechanism.";
const term = (name: string, quote = evidence) => ({ term: name, definition: "A part of the model that turns one sequence into another.", example: "", sourceEvidence: quote });
const lesson = (essentialTerms: ReturnType<typeof term>[], moreTerms: ReturnType<typeof term>[] = []) => BeginnerLessonSchema.parse({
  version: 2, suitable: true, reason: "", mainIdea: "Strong translation models connect an encoder and a decoder with attention.", sourceEvidence: evidence,
  essentialTerms, moreTerms, questions: [], help: null, writing: null, backgroundTopics: [],
});
const parse = (value: unknown) => parseBeginnerLesson(JSON.stringify(value), source, true);

test("F158: an invented vocabulary term is dropped instead of failing the lesson", () => {
  const parsed = parse(lesson([term("attention mechanism"), term("Encoder-decoder")], [term("sequence transduction"), term("beam search")]));
  assert.deepEqual(parsed.essentialTerms.map((t) => t.term), ["attention mechanism"]);
  assert.deepEqual(parsed.moreTerms.map((t) => t.term), ["sequence transduction"]);
});

test("F158: a term whose quote is not in the section is dropped too", () => {
  const parsed = parse(lesson([term("attention mechanism"), term("encoder", "The encoder reads every word at once.")]));
  assert.deepEqual(parsed.essentialTerms.map((t) => t.term), ["attention mechanism"]);
});

test("F158: a lesson whose every essential term is invented still fails; zero terms by choice is fine", () => {
  assert.throws(() => parse(lesson([term("Encoder-decoder")])), /Vocabulary must occur in the section/);
  assert.equal(parse(lesson([])).essentialTerms.length, 0);
  assert.equal(parse(lesson([], [term("beam search")])).moreTerms.length, 0, "only optional terms were invented");
});

test("F159: questions need a section with something to learn, judged without an AI call", () => {
  const long = "x".repeat(120);
  assert.equal(unsuitableSectionReason("guide", "This section describes the training regime for our models.", null) !== null, true);
  assert.equal(unsuitableSectionReason("questions", "This section describes the training regime for our models.", null) !== null, true, "the QA's one-sentence 5 Training");
  assert.equal(unsuitableSectionReason("questions", long, { suitable: false }) !== null, true, "its lesson found nothing to teach");
  assert.equal(unsuitableSectionReason("questions", long, { suitable: true }), null);
  assert.equal(unsuitableSectionReason("questions", long, null), null, "no lesson yet: questions are allowed");
  assert.equal(unsuitableSectionReason("guide", long, { suitable: false }), null, "a new lesson version may still be asked for");
});

test("F161: validation failures are summarized by schema path and rule, never by content", () => {
  const issues = z.object({ questions: z.array(z.object({ expectedConcepts: z.array(z.string()).min(2) })) }).safeParse({ questions: [{ expectedConcepts: ["SECRET PAPER TEXT"] }] });
  assert.equal(issues.success, false);
  const summary = validationSummary(issues.error);
  assert.match(summary, /questions\.0\.expectedConcepts/);
  assert.doesNotMatch(summary, /SECRET PAPER TEXT/);
  assert.equal(validationSummary(new Error("Vocabulary must occur in the section.")), "Vocabulary must occur in the section.");
  let thrown: unknown;
  try { parseGeneratedQuestions(JSON.stringify({ questions: [] }), { id: "s", title: "T", order: 1, content: "Body." }); } catch (error) { thrown = error; }
  assert.ok(thrown instanceof InvalidQuestionOutputError);
  assert.match(validationSummary(thrown), /questions/, "the question error keeps its schema detail");
  assert.equal(validationSummary("not json"), "unknown error");
});

test("F162: trailing empty LaTeXML cell lines are removed at load time", () => {
  const abstract = { id: "a", content: "We show that the Transformer generalizes well.\n\n |" };
  assert.equal(withoutTrailingCellLines([abstract])[0].content, "We show that the Transformer generalizes well.");
  const table = { id: "t", content: "Text.\n | BLEU | 28.4\n | " };
  assert.equal(withoutTrailingCellLines([table])[0].content, "Text.\n | BLEU | 28.4", "a data row stays; only empty cells go");
  const onlyCells = { id: "e", content: " |\n |" };
  assert.equal(withoutTrailingCellLines([onlyCells])[0], onlyCells, "a section that would become empty is left as it is");
  const plain = { id: "p", content: "No cells here." };
  assert.equal(withoutTrailingCellLines([plain])[0], plain);
});
