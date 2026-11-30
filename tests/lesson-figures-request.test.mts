import assert from "node:assert/strict";
import test from "node:test";
import { BEGINNER_PROMPT } from "../src/lib/beginner-lesson.ts";
import { GeminiInvalidResponseError, GeminiProviderError } from "../src/lib/gemini-errors.ts";
import { buildGuideParts, explainedFigureIds, nextGuideAttempt, type GuideFigureInput } from "../src/lib/guide-request.ts";
import { lessonMembers, lessonVersionedId, type ArxivFigure } from "../src/lib/lesson-figures.ts";

const BASE = "https://arxiv.org/html/2609.00693v1/";
const section = { id: "s1", title: "Method", order: 1, content: "We train the model as shown in Figure 1 and compare it in Figure 2." };
const REPAIR = "The previous result failed validation. Check exact quotes, that every vocabulary term is copied exactly as it is written in the section, distinct choices, lengths and suitability. Return the complete corrected lesson.";

function figure(figureId: string, label: string, caption: string): ArxivFigure {
  return { figureId, label, caption, images: [{ src: `${BASE}${figureId}.png`, width: 400, height: 200 }], sectionTitle: "Method", sectionOccurrence: 0 };
}

// Two figures chosen, but only the first image was fetched.
const input: GuideFigureInput = {
  figures: [figure("S1.F1", "Figure 1", "The training loop."), figure("S1.F2", "Figure 2", "Accuracy by epoch.")],
  images: [{ figureId: "S1.F1", mimeType: "image/png", base64: "iVBORw0KGgo=" }],
};

// Built the way generateSectionGuide built its single text part before figures existed.
function todaysParts(repair: boolean) {
  return [{ text: [
    BEGINNER_PROMPT,
    ...(repair ? [REPAIR] : []),
    `Section title: ${section.title}`,
    `Section content begins:\n${section.content}\nSection content ends.`,
  ].join("\n\n") }];
}

test("no figures gives today's single text part", () => {
  assert.deepEqual(buildGuideParts(section, null, "first"), todaysParts(false));
  assert.deepEqual(buildGuideParts(section, null, "repair"), todaysParts(true));
  assert.deepEqual(buildGuideParts(section, { figures: [], images: [] }, "first"), todaysParts(false));
  assert.deepEqual(buildGuideParts(section, { figures: [], images: [] }, "repair"), todaysParts(true));
});

test("first attempt sends captions then images in order", () => {
  const parts = buildGuideParts(section, input, "first");
  assert.equal(parts.length, 4);
  assert.deepEqual(parts[0], todaysParts(false)[0]);
  assert.deepEqual(parts[1], { text: [
    "Figures begin:",
    "[S1.F1] Figure 1 (image attached): The training loop.",
    "[S1.F2] Figure 2 (no image attached: write no note for it): Accuracy by epoch.",
    "Figures end.",
  ].join("\n") });
  assert.deepEqual(parts[2], { text: "Image for [S1.F1]" });
  assert.deepEqual(parts[3], { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } });
});

const captionsOnly = { text: [
  "Figures begin:",
  "[S1.F1] Figure 1 (no image attached: write no note for it): The training loop.",
  "[S1.F2] Figure 2 (no image attached: write no note for it): Accuracy by epoch.",
  "Figures end.",
  "No figure images are attached to this request; return figureNotes as an empty array.",
].join("\n") };

test("repair and no-images attempts send captions only", () => {
  const repair = buildGuideParts(section, input, "repair");
  const noImages = buildGuideParts(section, input, "no-images");
  assert.deepEqual(repair, [todaysParts(true)[0], captionsOnly]);
  assert.deepEqual(noImages, [todaysParts(false)[0], captionsOnly]);
  for (const parts of [repair, noImages]) assert.ok(parts.every((part) => !("inlineData" in part)));
});

test("first mode marks which figures have images attached", () => {
  const [, list] = buildGuideParts(section, input, "first");
  assert.ok("text" in list);
  assert.match(list.text, /^\[S1\.F1\] Figure 1 \(image attached\): /m);
  assert.match(list.text, /^\[S1\.F2\] Figure 2 \(no image attached: write no note for it\): /m);
  assert.doesNotMatch(list.text, /No figure images are attached/);
  // First mode with no fetched image: every line says so, and no image parts follow.
  const none = buildGuideParts(section, { figures: input.figures, images: [] }, "first");
  assert.equal(none.length, 2);
  assert.ok("text" in none[1]);
  assert.equal(none[1].text.match(/\(no image attached: write no note for it\)/g)?.length, 2);
  assert.doesNotMatch(none[1].text, /\(image attached\)/);
});

test("repair and no-images modes say no images are attached", () => {
  for (const mode of ["repair", "no-images"] as const) {
    const [, list] = buildGuideParts(section, input, mode);
    assert.ok("text" in list);
    assert.doesNotMatch(list.text, /\(image attached\)/, mode);
    assert.match(list.text, /Figures end\.\nNo figure images are attached to this request; return figureNotes as an empty array\.$/, mode);
  }
});

test("the prompt tells the model which figures to explain and how to name them", () => {
  assert.match(BEGINNER_PROMPT, /only for a figure marked "\(image attached\)"/);
  assert.match(BEGINNER_PROMPT, /figureId is the id inside the square brackets, without the brackets/);
  assert.match(BEGINNER_PROMPT, /Return figureNotes=\[\] when no figure has an image attached\./);
});

test("only figures whose image is sent may be explained", () => {
  assert.deepEqual([...explainedFigureIds(input, "first")], ["S1.F1"]);
  assert.equal(explainedFigureIds(input, "repair").size, 0);
  assert.equal(explainedFigureIds(input, "no-images").size, 0);
  assert.equal(explainedFigureIds(null, "first").size, 0);
  assert.equal(explainedFigureIds({ figures: input.figures, images: [] }, "first").size, 0);
});

test("the attempt policy allows one repair or one retry without images", () => {
  assert.equal(nextGuideAttempt(new GeminiInvalidResponseError(), "first", true), "repair");
  assert.equal(nextGuideAttempt(new GeminiInvalidResponseError(), "first", false), "repair");
  assert.equal(nextGuideAttempt(new GeminiProviderError(400), "first", true), "no-images");
  assert.equal(nextGuideAttempt(new GeminiProviderError(400), "first", false), null);
  assert.equal(nextGuideAttempt(new GeminiProviderError(500), "first", true), null);
  assert.equal(nextGuideAttempt(new Error("network"), "first", true), null);
  for (const attempt of ["repair", "no-images"] as const) {
    assert.equal(nextGuideAttempt(new GeminiInvalidResponseError(), attempt, true), null);
    assert.equal(nextGuideAttempt(new GeminiProviderError(400), attempt, true), null);
  }
});

const saved = [
  { id: "a", title: "Results", order: 1, content: "First results." },
  { id: "b", title: "Method", order: 2, content: "The method." },
  { id: "c", title: "Results", order: 3, content: "Second results." },
  { id: "d", title: "Discussion", order: 4, content: "Discussion." },
];

test("lesson members are the saved sections of the unit, with title occurrences", () => {
  assert.deepEqual(lessonMembers(saved, "c"), [{ title: "Results", occurrence: 1, content: "Second results." }]);
  assert.deepEqual(lessonMembers(saved, "merged-1-3"), [
    { title: "Results", occurrence: 0, content: "First results." },
    { title: "Method", occurrence: 0, content: "The method." },
    { title: "Results", occurrence: 1, content: "Second results." },
  ]);
  assert.deepEqual(lessonMembers(saved, "merged-2-9"), []);
  assert.deepEqual(lessonMembers(saved, "missing"), []);
});

test("only arXiv HTML papers with an id and version have a versioned id", () => {
  assert.equal(lessonVersionedId({ extractionMethod: "arxiv_html", arxivId: "2609.00693", version: "v1" }), "2609.00693v1");
  assert.equal(lessonVersionedId({ extractionMethod: "arxiv_latex", arxivId: "2609.00693", version: "v1" }), null);
  assert.equal(lessonVersionedId({ extractionMethod: "arxiv_html", arxivId: "2609.00693" }), null);
  assert.equal(lessonVersionedId({ extractionMethod: "arxiv_html", version: "v1" }), null);
  assert.equal(lessonVersionedId({ extractionMethod: "pdf" }), null);
  assert.equal(lessonVersionedId(undefined), null);
});
