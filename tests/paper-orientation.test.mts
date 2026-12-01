import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  InvalidPaperOrientationError, ORIENTATION_ABSTRACT_MAX, ORIENTATION_INPUT_MAX, ORIENTATION_PROMPT, PAPER_ORIENTATION_OUTPUT_SCHEMA,
  PaperOrientationRequestSchema, PaperOrientationSchema, SavedPaperOrientationSchema, difficultyLabel, orientationMatchesPaper,
  orientationPrompt, parsePaperOrientation, quoteInTexts, selectOrientationSource, truncateAtWord, type SavedPaperOrientation,
} from "../src/lib/paper-orientation.ts";
import { WorkspaceProgressSchema, emptyWorkspaceProgress, initialWorkspaceProgress, progressMatchesPaper } from "../src/lib/paper-workspaces.ts";
import type { OutlineSourceSection } from "../src/lib/section-outline.ts";

function section(order: number, title: string, content: string): OutlineSourceSection {
  return { id: `section-${order}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, title, order, content };
}

const abstractText = "The dominant sequence transduction models are based on complex recurrent or convolutional neural networks. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.";
const introText = "Recurrent neural networks have been firmly established as state of the art approaches in sequence modeling. This inherently sequential nature precludes parallelization within training examples.";
const paper = [
  section(1, "Abstract", abstractText),
  section(2, "1 Introduction", introText),
  section(3, "2 Background", "Background text that should not be chosen while an introduction exists."),
  section(4, "3 Model Architecture", "Encoder and decoder stacks."),
  section(5, "References", "[1] Some cited paper."),
];
const quote = "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.";
const good = {
  field: "Machine learning — natural language processing",
  question: "Can a model built only from attention translate text as well as recurrent models, while training faster?",
  questionQuote: quote,
  prerequisites: [
    { concept: "Neural network", explainer: "A model made of layers of simple units whose weights are learned from examples." },
    { concept: "Sequence model", explainer: "A model that reads or writes an ordered list of items, such as the words in a sentence." },
    { concept: "Attention", explainer: "A way for a model to weigh which parts of its input matter most for each output." },
  ],
  difficulty: "advanced",
  difficultyReason: "It assumes familiarity with deep learning and machine translation.",
};

describe("orientation schema", () => {
  it("accepts a complete orientation", () => {
    assert.equal(PaperOrientationSchema.safeParse(good).success, true);
  });

  it("requires three to five prerequisite concepts", () => {
    assert.equal(PaperOrientationSchema.safeParse({ ...good, prerequisites: good.prerequisites.slice(0, 2) }).success, false);
    const six = Array.from({ length: 6 }, (_, index) => ({ concept: `Concept ${index}`, explainer: "A short explainer." }));
    assert.equal(PaperOrientationSchema.safeParse({ ...good, prerequisites: six }).success, false);
    assert.equal(PaperOrientationSchema.safeParse({ ...good, prerequisites: six.slice(0, 5) }).success, true);
  });

  it("accepts only the three difficulty levels", () => {
    for (const difficulty of ["introductory", "intermediate", "advanced"]) assert.equal(PaperOrientationSchema.safeParse({ ...good, difficulty }).success, true);
    assert.equal(PaperOrientationSchema.safeParse({ ...good, difficulty: "expert" }).success, false);
    assert.equal(difficultyLabel("intermediate"), "Intermediate");
  });

  it("rejects extra keys, empty text, short quotes and over-long explainers", () => {
    assert.equal(PaperOrientationSchema.safeParse({ ...good, recommendations: ["Read this instead"] }).success, false);
    assert.equal(PaperOrientationSchema.safeParse({ ...good, field: "  " }).success, false);
    assert.equal(PaperOrientationSchema.safeParse({ ...good, questionQuote: "too short" }).success, false);
    assert.equal(PaperOrientationSchema.safeParse({ ...good, prerequisites: [...good.prerequisites.slice(0, 2), { concept: "Long", explainer: "x".repeat(321) }] }).success, false);
  });

  it("produces a JSON schema for structured output and a prompt that labels background and forbids recommendations", () => {
    assert.equal(PAPER_ORIENTATION_OUTPUT_SCHEMA.type, "object");
    assert.match(ORIENTATION_PROMPT, /EXACT contiguous quote/);
    assert.match(ORIENTATION_PROMPT, /not findings of this paper/);
    assert.match(ORIENTATION_PROMPT, /Do not recommend other papers/);
  });

  it("validates the request body strictly", () => {
    assert.equal(PaperOrientationRequestSchema.safeParse({ paperId: "a".repeat(64), regenerate: false }).success, true);
    assert.equal(PaperOrientationRequestSchema.safeParse({ paperId: "a".repeat(64) }).success, false);
    assert.equal(PaperOrientationRequestSchema.safeParse({ paperId: "a".repeat(64), regenerate: false, text: "inject" }).success, false);
  });
});

describe("orientation input bounding", () => {
  it("picks the abstract and the introduction, not background or back matter", () => {
    const excerpts = selectOrientationSource(paper);
    assert.deepEqual(excerpts?.map(({ sectionId }) => sectionId), ["section-1-abstract", "section-2-1-introduction"]);
    assert.equal(excerpts?.[0].text, abstractText);
  });

  it("falls back to the first two body sections when there is no abstract or introduction", () => {
    const sections = [section(1, "Front matter", "Opening text."), section(2, "Methods", "Method text."), section(3, "Results", "Result text.")];
    assert.deepEqual(selectOrientationSource(sections)?.map(({ sectionId }) => sectionId), ["section-1-front-matter", "section-2-methods"]);
  });

  it("uses a single section when the paper has only one, and null when it has no usable text", () => {
    assert.equal(selectOrientationSource([section(1, "Full text", "Only section.")])?.length, 1);
    assert.equal(selectOrientationSource([section(1, "References", "[1] A."), section(2, "Empty", "   ")]), null);
    assert.equal(selectOrientationSource([]), null);
  });

  it("caps the abstract and the total input length at word boundaries", () => {
    const long = (word: string) => `${word} `.repeat(4_000);
    const excerpts = selectOrientationSource([section(1, "Abstract", long("alpha")), section(2, "Introduction", long("beta"))]);
    assert.ok(excerpts);
    assert.ok(excerpts[0].text.length <= ORIENTATION_ABSTRACT_MAX);
    assert.ok(excerpts[0].text.endsWith("alpha"));
    assert.ok(excerpts.reduce((sum, { text }) => sum + text.length, 0) <= ORIENTATION_INPUT_MAX);
    assert.ok(excerpts[1].text.endsWith("beta"));
    assert.ok(orientationPrompt(excerpts).includes('Excerpt "Abstract" begins:'));
  });

  it("truncates without splitting a word", () => {
    assert.equal(truncateAtWord("one two three", 9), "one two");
    assert.equal(truncateAtWord("  short  ", 20), "short");
    assert.equal(truncateAtWord("unbroken", 4), "unbr");
  });
});

describe("quote verification", () => {
  const excerpts = selectOrientationSource(paper) ?? [];

  it("accepts a verbatim quote, ignoring whitespace differences", () => {
    assert.equal(parsePaperOrientation(JSON.stringify(good), excerpts).questionQuote, quote);
    assert.equal(quoteInTexts("We propose a new\n  simple network architecture", [abstractText]), true);
  });

  it("accepts a correctly copied quote from PDF-extracted text (F032)", () => {
    const pdfAbstract = "We introduce   Kestrel , a method for low-rank adap-\ntation of sensor models.";
    assert.equal(quoteInTexts("We introduce Kestrel, a method for low-rank adaptation of sensor models.", [pdfAbstract]), true);
  });

  it("rejects a paraphrased or invented quote", () => {
    const raw = JSON.stringify({ ...good, questionQuote: "We introduce a simple architecture built only on attention." });
    assert.throws(() => parsePaperOrientation(raw, excerpts), InvalidPaperOrientationError);
  });

  it("rejects a quote from outside the excerpts the model was given", () => {
    const raw = JSON.stringify({ ...good, questionQuote: "Background text that should not be chosen" });
    assert.throws(() => parsePaperOrientation(raw, excerpts), InvalidPaperOrientationError);
  });

  it("rejects invalid JSON and schema failures", () => {
    assert.throws(() => parsePaperOrientation("not json", excerpts), InvalidPaperOrientationError);
    assert.throws(() => parsePaperOrientation(JSON.stringify({ ...good, difficulty: "hard" }), excerpts), InvalidPaperOrientationError);
  });
});

describe("orientation persistence", () => {
  const saved: SavedPaperOrientation = { generatedAt: "2026-11-06T12:00:00.000Z", sourceSectionIds: ["section-1-abstract", "section-2-1-introduction"], content: PaperOrientationSchema.parse(good) };

  it("parses progress saved before T0034, which has no orientation", () => {
    const legacy = WorkspaceProgressSchema.parse(initialWorkspaceProgress(paper));
    assert.equal(legacy.orientation, undefined);
    assert.equal(progressMatchesPaper(legacy, paper), true);
  });

  it("round-trips a saved orientation through the progress JSON", () => {
    const progress = WorkspaceProgressSchema.parse(JSON.parse(JSON.stringify({ ...emptyWorkspaceProgress(), orientation: saved })));
    assert.deepEqual(progress.orientation, saved);
    assert.equal(progressMatchesPaper(progress, paper), true);
  });

  it("rejects malformed saved orientations", () => {
    assert.equal(SavedPaperOrientationSchema.safeParse({ ...saved, generatedAt: "yesterday" }).success, false);
    assert.equal(SavedPaperOrientationSchema.safeParse({ ...saved, sourceSectionIds: [] }).success, false);
    assert.equal(WorkspaceProgressSchema.safeParse({ ...emptyWorkspaceProgress(), orientation: { ...saved, extra: true } }).success, false);
  });

  it("refuses to save an orientation whose quote or sections do not belong to the paper", () => {
    const forged = { ...saved, content: { ...saved.content, questionQuote: "A sentence that the paper never contains." } };
    assert.equal(orientationMatchesPaper(forged, paper), false);
    assert.equal(progressMatchesPaper({ ...emptyWorkspaceProgress(), orientation: forged }, paper), false);
    assert.equal(orientationMatchesPaper({ ...saved, sourceSectionIds: ["section-9-unknown"] }, paper), false);
    assert.equal(orientationMatchesPaper(saved, paper), true);
  });
});

describe("T0106 LaTeX escapes", () => {
  const excerpts = selectOrientationSource(paper) ?? [];
  it("keeps LaTeX the model wrote with one backslash", () => {
    const raw = JSON.stringify({ ...good, difficultyReason: "It assumes you know why scores are scaled by MATH." }).replace("MATH", "\\frac{1}{\\\\sqrt{d_{k}}}");
    assert.equal(parsePaperOrientation(raw, excerpts).difficultyReason, `It assumes you know why scores are scaled by ${"\\frac{1}{\\sqrt{d_{k}}}"}.`);
  });
});
