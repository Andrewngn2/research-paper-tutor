import assert from "node:assert/strict";
import test from "node:test";
import { BEGINNER_OUTPUT_SCHEMA, BEGINNER_PROMPT, BeginnerLessonSchema, BeginnerProgressSchema, backgroundHandled, emptyBeginnerProgress, parseBeginnerLesson, parseGeneratedUnitLesson, LessonFigureSchema, versionedIdFromSrc, figureImageAlt, recordBackgroundChoice, recordChoice, requestLessonHelp, finishLesson, choiceOutcome, explainedIndependently, isHelpRequest, shuffleLessonChoices } from "../src/lib/beginner-lesson.ts";
import { SectionProgressSchema, emptySectionProgress } from "../src/lib/paper-workspaces.ts";
import { SectionGuideSchema } from "../src/lib/guides.ts";
import { GenerationArtifactSchema } from "../src/lib/generation-cache.ts";
import { GENERATION_VERSIONS, generationFingerprint } from "../src/lib/generation-cache-identity.ts";

const source = "The researchers tested water filters. The filter removed sand from water. The study did not test whether the water was safe to drink.";
const quote = "The filter removed sand from water.";
const question = { question: "What did the filter remove?", correctIndex: 1, sourceEvidence: quote, options: [
  { text: "Salt", explanation: "The passage reports sand removal, not salt removal." },
  { text: "Sand", explanation: "The passage says the filter removed sand from water." },
  { text: "All harmful things", explanation: "Removing sand does not show that every harmful thing was removed." },
] };
const lesson = BeginnerLessonSchema.parse({ version: 1, suitable: true, reason: "", mainIdea: "The tested filter removed sand, but drinking safety was not tested.", sourceEvidence: quote,
  essentialTerms: [{ term: "filter", definition: "Something that lets water through while holding back some material.", example: "A strainer holds back pasta while water flows through.", sourceEvidence: quote }], moreTerms: [],
  help: { background: "Removing visible dirt and making water safe to drink are different things.", example: "A strainer catches pasta but does not catch everything dissolved in water.", limits: "A kitchen strainer is only an example, not the filter used in the study.", check: question },
  questions: [{ ...question, question: "What did the researchers test?", correctIndex: 0, sourceEvidence: "The researchers tested water filters.", options: [{ text: "Water filters", explanation: "The first sentence says that the researchers tested water filters." }, { text: "Water temperature", explanation: "The passage does not report a temperature test." }, { text: "Drinking safety", explanation: "The passage explicitly says drinking safety was not tested." }] }, question],
  writing: { question: "What does this section tell us about the filter?", starter: "The researchers found that…", rubric: ["States that the filter removed sand.", "Does not claim the study proved drinking safety."], sourceEvidence: quote },
});

test("validates grounded lessons and rejects fabricated evidence, filler terms, duplicate choices and missing practice", () => {
  assert.deepEqual(parseBeginnerLesson(JSON.stringify(lesson), source), lesson);
  assert.throws(() => parseBeginnerLesson(JSON.stringify({ ...lesson, sourceEvidence: "It removed all bacteria." }), source));
  assert.throws(() => parseBeginnerLesson(JSON.stringify({ ...lesson, essentialTerms: [{ ...lesson.essentialTerms[0], term: "bacteria" }] }), source));
  assert.equal(BeginnerLessonSchema.safeParse({ ...lesson, questions: [question] }).success, false);
  assert.equal(BeginnerLessonSchema.safeParse({ ...lesson, questions: [question, question] }).success, false);
  assert.equal(BeginnerLessonSchema.safeParse({ ...lesson, help: null }).success, false);
  assert.equal(BeginnerLessonSchema.safeParse({ ...lesson, essentialTerms: Array(4).fill(lesson.essentialTerms[0]) }).success, false);
  assert.equal(BeginnerLessonSchema.safeParse({ ...lesson, questions: [{ ...question, options: Array(3).fill(question.options[0]) }, question] }).success, false);
});

test("unit background is generated with the lesson, grounded, and can be skipped only by a correct quick check", () => {
  const topic = { title: "Filtering particles", neededFor: quote, explanation: "A filter can hold back some particles while liquid passes through.", example: "A kitchen strainer separates pasta from water.", paperConnection: "The paper tests one kind of material that the filter removed.", precheck: question, aftercheck: { ...question, question: "How does the filter in this paper show selective removal?" } };
  const unit = { ...lesson, version: 2, help: null, questions: [], writing: null, backgroundTopics: [topic] };
  assert.ok(parseBeginnerLesson(JSON.stringify(unit), source, true));
  assert.throws(() => parseBeginnerLesson(JSON.stringify({ ...unit, backgroundTopics: [{ ...topic, neededFor: "The paper proved the water was safe." }] }), source, true));
  assert.equal(BeginnerLessonSchema.safeParse({ ...unit, backgroundTopics: [{ ...topic, aftercheck: question }] }).success, false);
  assert.throws(() => parseBeginnerLesson(JSON.stringify(lesson), source, true));
  let progress = emptyBeginnerProgress(1);
  assert.equal(backgroundHandled(progress), false);
  progress = recordBackgroundChoice(progress, topic, 0, "precheck", 1);
  assert.equal(progress.backgroundAttempts?.[0].precheckCorrect, true);
  assert.equal(backgroundHandled(progress), true);
  assert.deepEqual(recordBackgroundChoice(progress, topic, 0, "aftercheck", 1), progress, "Known topics do not need a second check");
  let learning = recordBackgroundChoice(emptyBeginnerProgress(1), topic, 0, "precheck", 0);
  assert.equal(backgroundHandled(learning), false);
  learning = recordBackgroundChoice(learning, topic, 0, "aftercheck", 1);
  assert.equal(backgroundHandled(learning), true);
  assert.ok(BeginnerProgressSchema.safeParse(learning).success);
});

test("unsuitable content has a reason and no forced quiz; zero vocabulary is valid", () => {
  assert.equal(BeginnerLessonSchema.safeParse({ ...lesson, essentialTerms: [] }).success, true);
  const unavailable = { ...lesson, suitable: false, reason: "There is not enough content for two useful questions.", questions: [], writing: null, help: null };
  assert.equal(BeginnerLessonSchema.safeParse(unavailable).success, true);
  assert.equal(BeginnerLessonSchema.safeParse({ ...unavailable, questions: [question] }).success, false);
});

test("help is not a failed attempt; later help never rewrites earlier independent answers", () => {
  let progress = recordChoice(emptyBeginnerProgress(), lesson, 0, 0);
  assert.equal(choiceOutcome(lesson.questions[0], progress.attempts[0]), "Answered correctly without help");
  progress = requestLessonHelp(progress);
  assert.equal(progress.attempts[1].selection, null);
  assert.equal(progress.attempts[0].assisted, false);
  progress = recordChoice(progress, lesson, 1, 1);
  assert.equal(choiceOutcome(lesson.questions[1], progress.attempts[1]), "Practiced with help");
  assert.deepEqual(recordChoice(progress, lesson, 0, 2), progress, "Submitted choices are immutable; no retry loop");
});

test("incorrect selections and skips allow completion without writing and remain reviewable", () => {
  const start = emptyBeginnerProgress();
  assert.equal(finishLesson(start).step, "vocabulary");
  let progress = recordChoice(start, lesson, 0, 1);
  progress = recordChoice(progress, lesson, 1, null);
  progress = finishLesson(progress);
  assert.equal(progress.step, "recap");
  assert.equal(progress.reachedRecap, true, "Reaching the recap is remembered after the step moves back (T0086)");
  assert.ok(progress.attempts.every((a) => a.review));
  assert.equal(progress.submittedWriting, null);
  const later = recordChoice(progress, lesson, 1, 1);
  assert.equal(later.attempts[1].assisted, true, "Recap reveals the idea, so a later answer is assisted");
});

test("help phrases bypass grading; ordinary answers still receive feedback", () => {
  for (const value of ["I don't know", "I don’t understand.", "idk", "I'm confused", "help me!"]) assert.equal(isHelpRequest(value), true, value);
  assert.equal(isHelpRequest("I don't know whether the water is safe, because it was not tested."), false);
});

test("only a supported, unassisted written explanation can be called independent", () => {
  const progress = emptyBeginnerProgress();
  assert.equal(explainedIndependently(progress), false);
  progress.submittedWriting = "The filter removed sand, but safety was not tested.";
  progress.writingGrade = { score: 2, maxScore: 2, correctConcepts: ["Sand removed"], missingConcepts: [], misconceptions: [], feedback: "Your sentence captures the finding without claiming the water is safe." };
  assert.equal(explainedIndependently(progress), true);
  assert.equal(explainedIndependently({ ...progress, writingAssisted: true }), false);
  assert.equal(explainedIndependently({ ...progress, writingGrade: { ...progress.writingGrade, score: 1 } }), false);
});

test("progress round trips by artifact version without inventing history for older attempts", () => {
  const old = emptySectionProgress();
  assert.equal(SectionProgressSchema.parse(old).beginner, undefined);
  const first = "00000000-0000-4000-8000-000000000001";
  const second = "00000000-0000-4000-8000-000000000002";
  const assisted = recordChoice(requestLessonHelp(emptyBeginnerProgress()), lesson, 0, 0);
  const independent = recordChoice(emptyBeginnerProgress(), lesson, 0, 0);
  const saved = { ...old, beginner: { [first]: assisted, [second]: independent } };
  const loaded = SectionProgressSchema.parse(JSON.parse(JSON.stringify(saved)));
  assert.equal(loaded.beginner?.[first].attempts[0].assisted, true);
  assert.equal(loaded.beginner?.[second].attempts[0].assisted, false);
  assert.deepEqual(loaded.answers, old.answers);
});

test("new and legacy guide artifacts remain readable; new fingerprint is stable and versioned", () => {
  const item = { text: "Notice what the experiment tests.", sourceEvidence: quote };
  const legacy = { objective: item, prerequisiteConcepts: [], keyIdeas: [item, item], terminology: [], readingPrompts: [item, item], sourceSection: { id: "s1", title: "Findings", order: 1 } };
  assert.equal(SectionGuideSchema.parse(legacy).beginner, undefined);
  const modern = { ...legacy, beginner: lesson, keyIdeas: [], readingPrompts: [] };
  assert.equal(SectionGuideSchema.safeParse(modern).success, true);
  assert.equal(SectionGuideSchema.safeParse({ ...legacy, keyIdeas: [] }).success, false);
  const artifact = { id: "00000000-0000-4000-8000-000000000001", kind: "guide", sectionId: "s1", version: 1, createdAt: "2026-11-05T00:00:00Z", model: "test", promptVersion: "guide-1", schemaVersion: "guide-1", content: legacy };
  assert.equal(GenerationArtifactSchema.safeParse(artifact).success, true);
  assert.equal(GenerationArtifactSchema.safeParse({ ...artifact, content: modern, version: 2 }).success, true);
  const section = { ...legacy.sourceSection, content: source };
  assert.equal(generationFingerprint("guide", section, "test"), generationFingerprint("guide", section, "test"));
});

test("choice order is shuffled deterministically without changing which option is supported", () => {
  const firstCorrect = { ...lesson, questions: lesson.questions.map((q) => ({ ...q, options: [q.options[q.correctIndex], ...q.options.filter((_, i) => i !== q.correctIndex)], correctIndex: 0 })) };
  const shuffled = shuffleLessonChoices(firstCorrect);
  assert.deepEqual(shuffleLessonChoices(firstCorrect), shuffled, "Same lesson, same order");
  const checks = [...shuffled.questions, shuffled.help!.check];
  const originals = [...firstCorrect.questions, firstCorrect.help!.check];
  checks.forEach((choice, i) => {
    assert.equal(choice.options[choice.correctIndex].text, originals[i].options[originals[i].correctIndex].text);
    assert.deepEqual([...choice.options].sort((a, b) => a.text.localeCompare(b.text)), [...originals[i].options].sort((a, b) => a.text.localeCompare(b.text)), "Explanations travel with their options");
  });
  assert.notEqual(shuffled.questions[0].correctIndex, shuffled.questions[1].correctIndex, "The two checks never share a correct position");
  assert.ok(BeginnerLessonSchema.safeParse(shuffled).success);
  const unsuitable = { ...lesson, suitable: false, reason: "Too short.", questions: [], help: null, writing: null };
  assert.deepEqual(shuffleLessonChoices(unsuitable), unsuitable);
});

test("Transformer abstract, substantive excerpt and unsuitable fixtures retain exact evidence", async () => {
  const { readFile } = await import("node:fs/promises");
  const cases: Array<{source:string; lesson: unknown}> = JSON.parse(await readFile(new URL("./fixtures/beginner-lessons.json", import.meta.url), "utf8"));
  for (const fixture of cases) assert.ok(parseBeginnerLesson(JSON.stringify(fixture.lesson), fixture.source));
});

test("parseBeginnerLesson accepts correctly copied evidence from PDF-extracted text (F032)", () => {
  const pdfSource = "The researchers tested water fil-\nters . The filter removed sand from wa-\nter. The study did not test whether the water was safe to drink.";
  assert.deepEqual(parseBeginnerLesson(JSON.stringify(lesson), pdfSource), lesson);
});

test("progress saved before T0086 parses without reachedRecap", () => {
  const legacy = { ...emptyBeginnerProgress(), step: "recap" as const };
  assert.equal(BeginnerProgressSchema.parse(legacy).reachedRecap, undefined);
  assert.equal(BeginnerProgressSchema.parse({ ...legacy, reachedRecap: true }).reachedRecap, true);
  assert.equal(BeginnerProgressSchema.safeParse({ ...legacy, reachedRecap: false }).success, false);
});

const figureImage = { src: "https://arxiv.org/html/2609.00693v1/x1.png", width: 600, height: 400 };
const sentFigures = [
  { figureId: "S1.F1", label: "Figure 1", caption: "Sand removed by the filter over time in the lab.", images: [figureImage] },
  { figureId: "S1.F2", label: "Figure 2", caption: "Water clarity before and after filtering.", images: [figureImage] },
];
const unitLesson = { ...lesson, version: 2, help: null, questions: [], writing: null, backgroundTopics: [] };
const note = (figureId: string, sourceEvidence: string) => ({ figureId, explanation: "The plot shows sand falling as the filter runs.", lookFor: "Where the line drops", sourceEvidence });
const parseUnit = (figureNotes: unknown[], figures = sentFigures, explained = new Set(["S1.F1", "S1.F2"])) =>
  parseGeneratedUnitLesson(JSON.stringify({ ...unitLesson, figureNotes }), source, figures, explained);

test("lessons without figures still parse", () => {
  assert.equal(BeginnerLessonSchema.safeParse(unitLesson).success, true);
  assert.ok(parseBeginnerLesson(JSON.stringify(unitLesson), source, true));
  const parsed = parseUnit([], []);
  assert.equal("figures" in parsed, false);
  assert.equal("figureNotes" in parsed, false);
});

test("figure notes attach to the figures that were sent", () => {
  const parsed = parseUnit([note("S1.F1", quote), note("S1.F2", "Water clarity before and after filtering.")]);
  assert.equal(parsed.figures?.length, 2);
  assert.equal(parsed.figures?.[0].explanation, "The plot shows sand falling as the filter runs.");
  assert.equal(parsed.figures?.[1].sourceEvidence, "Water clarity before and after filtering.");
  assert.equal(parsed.figures?.[0].caption, sentFigures[0].caption);
  assert.equal("figureNotes" in parsed, false);
  assert.ok(BeginnerLessonSchema.safeParse(parsed).success);
});

test("invalid figure notes are dropped, not fatal", () => {
  const unknown = parseUnit([note("S9.F9", quote)]);
  assert.deepEqual(unknown.figures?.map((f) => f.explanation), [null, null]);
  const duplicate = parseUnit([note("S1.F1", quote), { ...note("S1.F1", quote), explanation: "A second, different explanation of the plot." }]);
  assert.equal(duplicate.figures?.[0].explanation, "The plot shows sand falling as the filter runs.");
  const invented = parseUnit([note("S1.F1", "The filter removed all the bacteria."), note("S1.F2", quote)]);
  assert.equal(invented.figures?.[0].explanation, null);
  assert.equal(invented.figures?.[0].lookFor, null);
  assert.equal(invented.figures?.[0].sourceEvidence, null);
  assert.equal(invented.figures?.[1].explanation !== null, true);
  const captionOnly = parseUnit([note("S1.F1", quote), note("S1.F2", quote)], sentFigures, new Set(["S1.F1"]));
  assert.equal(captionOnly.figures?.[0].explanation !== null, true);
  assert.equal(captionOnly.figures?.[1].explanation, null);
  assert.equal(captionOnly.figures?.[1].caption, sentFigures[1].caption);
});

test("a figure image source outside arXiv HTML is rejected by the schema", () => {
  const figure = { figureId: "F1", label: "Figure 1", caption: "", explanation: null, lookFor: null, sourceEvidence: null };
  assert.equal(LessonFigureSchema.safeParse({ ...figure, images: [figureImage] }).success, true);
  assert.equal(LessonFigureSchema.safeParse({ ...figure, images: [{ ...figureImage, src: "https://example.com/html/x1.png" }] }).success, false);
  assert.equal(LessonFigureSchema.safeParse({ ...figure, images: [{ ...figureImage, src: "javascript:alert(1)" }] }).success, false);
});

test("versionedIdFromSrc reads the arXiv id from an image source", () => {
  assert.equal(versionedIdFromSrc("https://arxiv.org/html/2609.00693v1/x1.png"), "2609.00693v1");
  assert.equal(versionedIdFromSrc("https://example.com/html/2609.00693v1/x1.png"), null);
  assert.equal(versionedIdFromSrc("https://arxiv.org/abs/2609.00693v1"), null);
  assert.equal(versionedIdFromSrc("not a url"), null);
});

test("the generation version is guide-5-figures", () => {
  assert.equal(GENERATION_VERSIONS.guide.promptVersion, "guide-5-figures");
  assert.equal(GENERATION_VERSIONS.guide.schemaVersion, "guide-5-figures");
});

test("malformed figure notes are dropped and the lesson still parses", () => {
  const good = note("S1.F2", quote);
  const parsed = parseUnit([
    good,
    { ...note("S1.F1", quote), lookFor: "short" },
    { ...note("S1.F1", quote), explanation: "too short" },
    { figureId: "S1.F1", explanation: "The plot shows sand falling as the filter runs." },
    { ...note("S1.F1", quote), sourceEvidence: "x".repeat(601) },
    { ...note("S1.F1", quote), extra: true },
  ]);
  assert.deepEqual(parsed.figures?.map((f) => f.explanation !== null), [false, true]);
  const five = parseUnit([note("S1.F1", quote), note("S1.F2", quote), good, good, good]);
  assert.equal(five.figures?.length, 2);
});

test("oversized figure metadata is clamped, not fatal", () => {
  const big = { figureId: "S1.F1", label: "L".repeat(100), caption: "c".repeat(1300), images: Array.from({ length: 10 }, () => figureImage) };
  const parsed = parseUnit([], [big], new Set());
  assert.equal(parsed.figures?.[0].label.length, 80);
  assert.equal(parsed.figures?.[0].images.length, 8);
  assert.equal(parsed.figures?.[0].caption.length, 1200);
});

test("the Gemini output schema has no \"not\" keyword and no figures property", () => {
  const json = JSON.stringify(BEGINNER_OUTPUT_SCHEMA);
  assert.equal(json.includes('"not"'), false);
  assert.equal("figures" in (BEGINNER_OUTPUT_SCHEMA.properties as object), false);
  assert.equal("figureNotes" in (BEGINNER_OUTPUT_SCHEMA.properties as object), true);
});

test("figureImageAlt uses the label and caption, numbers panels, and stays short", () => {
  const figure = { label: "Figure 1", caption: "The Transformer -\n model architecture." };
  assert.equal(figureImageAlt(figure, 0, 1), "Figure 1: The Transformer - model architecture.");
  assert.equal(figureImageAlt(figure, 1, 2), "Figure 1, panel 2 of 2: The Transformer - model architecture.");
  assert.equal(figureImageAlt({ label: "Figure 3", caption: "  " }, 0, 1), "Figure 3");
  const long = figureImageAlt({ label: "Figure 2", caption: "word ".repeat(100) }, 0, 1);
  assert.ok(long.length <= 250, `alt is ${long.length} characters`);
  assert.ok(long.endsWith("word…"));
  assert.ok(long.startsWith("Figure 2: word word"));
});

test("LaTeX quotes whose backslashes the model left unescaped in JSON still match the section", () => {
  // The section stores inline math as LaTeX. Gemini sometimes writes `\text` in JSON without escaping the backslash,
  // so JSON.parse turns it into a tab plus "ext" (and `\nabla` into a line break plus "abla").
  const mathSource = `${source} Instead of a single attention function with d_{\\text{model}}-dimensional keys, we project them. The gradient \\nabla f points uphill.`;
  const mathQuote = "Instead of a single attention function with d_{\\text{model}}-dimensional keys, we project them.";
  const gradientQuote = "The gradient \\nabla f points uphill.";
  const unescaped = (value: string) => value.replaceAll("\\\\", "\\");
  const raw = unescaped(JSON.stringify({ ...lesson, sourceEvidence: mathQuote, essentialTerms: [{ ...lesson.essentialTerms[0], sourceEvidence: gradientQuote }] }));
  assert.equal(JSON.parse(raw).sourceEvidence.includes("\t"), true, "fixture reproduces the tab from an unescaped \\text");
  const parsed = parseBeginnerLesson(raw, mathSource);
  assert.equal(parsed.sourceEvidence, mathQuote);
  assert.equal(parsed.essentialTerms[0].sourceEvidence, gradientQuote);
  assert.match(BEGINNER_PROMPT, /copy any LaTeX in it character for character/);
  // A quote that is simply not in the section still fails.
  assert.throws(() => parseBeginnerLesson(unescaped(JSON.stringify({ ...lesson, sourceEvidence: "With d_{\\text{other}} keys we project nothing." })), mathSource));
});

test("a quote that starts with an unescaped LaTeX command is restored before whitespace is trimmed", () => {
  const mathSource = `${source} \\text{where} the heads attend in parallel.`;
  const leading = "\\text{where} the heads attend in parallel.";
  const raw = JSON.stringify({ ...lesson, sourceEvidence: leading }).replaceAll("\\\\", "\\");
  assert.equal(JSON.parse(raw).sourceEvidence.startsWith("\t"), true, "fixture starts the quote with a tab, as Gemini's unescaped \\text does");
  assert.equal(parseBeginnerLesson(raw, mathSource).sourceEvidence, leading);
});

test("the prompt asks for quotes from ordinary sentences, never displayed equations", () => {
  assert.match(BEGINNER_PROMPT, /never quote a displayed equation/);
  assert.match(BEGINNER_PROMPT, /start the quote where its sentence starts/);
});

test("each figure reports why it has or lacks a note (T0108)", () => {
  const outcomes: unknown[] = [];
  const report = (list: readonly unknown[]) => { outcomes.push(...list); };
  const three = [...sentFigures, { figureId: "S1.F3", label: "Figure 3", caption: "A third plot.", images: [figureImage] }];
  const four = [...three, { figureId: "S1.F4", label: "Figure 4", caption: "A fourth plot.", images: [figureImage] }];
  parseGeneratedUnitLesson(
    JSON.stringify({ ...unitLesson, figureNotes: [note("S1.F1", quote), note("S1.F2", "The filter removed all the bacteria."), { ...note("S1.F3", quote), explanation: "short" }] }),
    source, four, new Set(["S1.F1", "S1.F2", "S1.F3"]), report,
  );
  assert.deepEqual(outcomes, [
    { figureId: "S1.F1", outcome: "explained" },
    { figureId: "S1.F2", outcome: "quote-not-found" },
    { figureId: "S1.F3", outcome: "invalid-note" },
    { figureId: "S1.F4", outcome: "no-image" },
  ]);
  const missing: unknown[] = [];
  parseGeneratedUnitLesson(JSON.stringify({ ...unitLesson, figureNotes: [] }), source, sentFigures, new Set(["S1.F1"]), (list) => { missing.push(...list); });
  assert.deepEqual(missing, [{ figureId: "S1.F1", outcome: "no-note" }, { figureId: "S1.F2", outcome: "no-image" }]);
});

test("a note quoting the caption with its label in front counts, as the paper prints it (T0108)", () => {
  const parsed = parseUnit([note("S1.F2", "Figure 2: Water clarity before and after filtering.")]);
  assert.equal(parsed.figures?.[1].explanation, "The plot shows sand falling as the filter runs.");
  assert.equal(parsed.figures?.[1].sourceEvidence, "Figure 2: Water clarity before and after filtering.");
  const wrongLabel = parseUnit([note("S1.F2", "Figure 7: Water clarity before and after filtering.")]);
  assert.equal(wrongLabel.figures?.[1].explanation, null);
});
