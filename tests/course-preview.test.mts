import assert from "node:assert/strict";
import test from "node:test";
import { previewFromGuide } from "../src/lib/course-preview.ts";
import { SectionGuideSchema } from "../src/lib/guides.ts";

const quote = "The model compares each position with every other position in a sequence.";
const choice = (question: string) => ({ question, options: [
  { text: "Across the sequence", explanation: "The positions can use information from one another." },
  { text: "Only the first word", explanation: "The comparison includes other positions too." },
  { text: "Only nearby words", explanation: "The comparison is not limited to nearby positions." },
], correctIndex: 0, sourceEvidence: quote });
const base = { objective: { text: "The model relates positions across a sequence.", sourceEvidence: quote }, prerequisiteConcepts: [], keyIdeas: [], terminology: [], readingPrompts: [], sourceSection: { id: "s1", title: "Architecture", order: 1 } };

test("a generated unit card previews actual background, terms and paper focus", () => {
  const guide = SectionGuideSchema.parse({ ...base, beginner: {
    version: 2, suitable: true, reason: "", mainIdea: "The model uses comparisons to relate positions across a sequence.", sourceEvidence: quote,
    essentialTerms: [{ term: "position", definition: "A place in the sequence of words the model receives.", example: "A sentence has several word positions.", sourceEvidence: quote }], moreTerms: [],
    help: null, questions: [], writing: null,
    backgroundTopics: [{ title: "Word relationships", neededFor: quote, explanation: "A word can depend on words elsewhere in a sentence.", example: "A pronoun can point back to an earlier noun.", paperConnection: "The comparison lets positions use one another.", precheck: choice("How can one word depend on another word?"), aftercheck: choice("What can a position draw from another position?") }],
  } });
  const preview = previewFromGuide(guide);
  assert.deepEqual(preview.background, [{ label: "Word relationships", detail: "A word can depend on words elsewhere in a sentence." }]);
  assert.equal(preview.vocabulary[0].label, "position");
  assert.equal(preview.paper.focus, "The model uses comparisons to relate positions across a sequence.");
  assert.equal(preview.paper.quote, quote);
});

test("older guides still provide a useful course card preview", () => {
  const guide = SectionGuideSchema.parse({ ...base,
    prerequisiteConcepts: [{ text: "Words can relate across a sequence.", sourceEvidence: quote }],
    keyIdeas: [{ text: "The model compares positions in a sequence.", sourceEvidence: quote }, { text: "The comparison uses the full sequence.", sourceEvidence: quote }],
    terminology: [{ term: "position", meaning: "A location in the sequence of input words.", sourceEvidence: quote }],
    readingPrompts: [{ text: "Look for what the model compares in the sentence.", sourceEvidence: quote }, { text: "Ask how a distant word can matter here.", sourceEvidence: quote }],
  });
  const preview = previewFromGuide(guide);
  assert.equal(preview.background[0].label, "Words can relate across a sequence.");
  assert.equal(preview.vocabulary[0].detail, "A location in the sequence of input words.");
  assert.equal(preview.paper.focus, base.objective.text);
});
