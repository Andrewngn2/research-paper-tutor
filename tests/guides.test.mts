import assert from "node:assert/strict";
import test from "node:test";

import { InvalidSectionGuideError, SectionGuideSchema, parseSectionGuide } from "../src/lib/guides.ts";

const section = {
  id: "section-2-introduction",
  title: "Introduction",
  order: 2,
  content: "The study examines how data availability statements describe access to research data. Authors may deposit datasets in public repositories. The article calls this a data availability statement.",
};

const item = (text: string, sourceEvidence: string) => ({ text, sourceEvidence });

function draft() {
  return {
    objective: item("Notice how the paper describes statements about data access.", "data availability statements describe access to research data"),
    prerequisiteConcepts: [item("Recognize that datasets can be deposited in repositories.", "Authors may deposit datasets in public repositories")],
    keyIdeas: [
      item("Watch how the section connects statements with access to data.", "statements describe access to research data"),
      item("Notice the repository as one route for making data available.", "deposit datasets in public repositories"),
    ],
    terminology: [{ term: "data availability statement", meaning: "A statement describing access to research data.", sourceEvidence: "article calls this a data availability statement" }],
    readingPrompts: [
      item("As you read, notice what information the statement communicates.", "statements describe access to research data"),
      item("Look for the repository example and its role in data access.", "deposit datasets in public repositories"),
    ],
  };
}

test("validates the full guide and attaches the server-selected section reference", () => {
  const guide = parseSectionGuide(JSON.stringify(draft()), section);
  assert.equal(SectionGuideSchema.safeParse(guide).success, true);
  assert.deepEqual(guide.sourceSection, { id: section.id, title: section.title, order: section.order });
  assert.equal(guide.keyIdeas.length, 2);
});

test("rejects malformed, incomplete, and unsupported guide output", () => {
  assert.throws(() => parseSectionGuide("not json", section), InvalidSectionGuideError);
  assert.throws(() => parseSectionGuide(JSON.stringify({ ...draft(), keyIdeas: [] }), section), InvalidSectionGuideError);
  const unsupported = draft();
  unsupported.objective.sourceEvidence = "The paper reports a randomized clinical trial.";
  assert.throws(() => parseSectionGuide(JSON.stringify(unsupported), section), InvalidSectionGuideError);
});

test("matches source evidence across harmless whitespace and case variation", () => {
  const evidenceVariation = draft();
  evidenceVariation.objective.sourceEvidence = "DATA availability statements   describe access to research data";
  assert.equal(parseSectionGuide(JSON.stringify(evidenceVariation), section).objective.text, draft().objective.text);
});

test("matches source evidence across PDF line-wrap hyphenation and punctuation", () => {
  const wrappedSection = {
    ...section,
    content: `${section.content} A multi-\nmodel forecast was evaluated.`,
  };
  const evidenceVariation = draft();
  evidenceVariation.objective.sourceEvidence = "A multi-model forecast was evaluated";
  evidenceVariation.readingPrompts[0].sourceEvidence = "data availability—statements describe access to research data";

  assert.equal(parseSectionGuide(JSON.stringify(evidenceVariation), wrappedSection).objective.text, draft().objective.text);
});
