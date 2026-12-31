import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  WorkspaceProgressSchema, emptyWorkspaceProgress, initialWorkspaceProgress, progressMatchesPaper, type WorkspaceProgress,
} from "../src/lib/paper-workspaces.ts";
import { splitIntoSections } from "../src/lib/paper-sections.ts";
import {
  approximateLength, badSplitMessage, buildSectionOutline, canMergeIntoPrevious, defaultSectionOutline, detectBadSplit,
  isBackMatterTitle, markOutlineReviewed, mergeOutlineEntryIntoPrevious, navigableSections, resolveLearningSection,
  selectNavigableSectionId, setOutlineEntrySkipped, unmergeOutlineEntry, type OutlineSourceSection,
} from "../src/lib/section-outline.ts";

function section(order: number, title: string, content = `${title} body text. `.repeat(20)): OutlineSourceSection {
  return { id: `section-${order}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, title, order, content };
}

// The arXiv ingester appends a "References" section after the body (src/lib/arxiv-source.ts).
const paper = [
  section(1, "Abstract"),
  section(2, "Introduction"),
  section(3, "Methods"),
  section(4, "Results"),
  section(5, "Acknowledgments"),
  section(6, "Appendix A: Proofs"),
  section(7, "References"),
];
const ids = paper.map(({ id }) => id);

describe("back matter detection", () => {
  it("recognizes references, bibliographies, acknowledgments and appendices, including numbered variants", () => {
    for (const title of [
      "References", "REFERENCES", "7 References", "7. References", "Bibliography", "Acknowledgments", "Acknowledgements",
      "VI. ACKNOWLEDGMENTS", "Acknowledgment", "Appendix", "Appendix A: Proofs", "A. Appendix", "A Appendix", "Appendices",
      "Appendixes", "10.2 Appendix", "  references  ",
    ]) assert.equal(isBackMatterTitle(title), true, title);
  });

  it("leaves body sections included", () => {
    for (const title of ["Introduction", "Methods", "Related work", "Referenced datasets", "Discussion", "Front matter", "Full text", "Results and appendix notes"]) {
      assert.equal(isBackMatterTitle(title), false, title);
    }
  });
});

describe("default and legacy outlines", () => {
  it("starts a new paper with back matter skipped and the outline unreviewed", () => {
    const outline = defaultSectionOutline(paper);
    assert.deepEqual(outline, { reviewed: false, skipped: [ids[4], ids[5], ids[6]], mergedWithPrevious: [] });
    assert.deepEqual(navigableSections(buildSectionOutline(paper, outline)).map(({ title }) => title), ["Abstract", "Introduction", "Methods", "Results"]);
    assert.deepEqual(initialWorkspaceProgress(paper), { ...emptyWorkspaceProgress(), outline });
  });

  it("also skips a short front matter, such as a licence notice (T0113)", () => {
    const licence = section(0, "Front matter", "Provided proper attribution is provided, Google hereby grants permission to reproduce the tables and figures in this paper solely for use in journalistic or scholarly works.");
    const withLicence = [licence, ...paper];
    const outline = defaultSectionOutline(withLicence);
    assert.deepEqual(outline.skipped, [licence.id, ids[4], ids[5], ids[6]]);
    assert.deepEqual(navigableSections(buildSectionOutline(withLicence, outline))[0].title, "Abstract");
  });

  it("skips the title page above the abstract, whose text is authors and affiliations", () => {
    const titled = [
      section(1, "Front matter", "Permission notice."), section(2, "Attention Is All You Need", "Ashish Vaswani Google Brain ".repeat(40)),
      section(3, "Abstract", "We propose the Transformer."), section(4, "1 Introduction", "Recurrent networks."), section(5, "References", "[1]"),
    ];
    const outline = defaultSectionOutline(titled);
    assert.deepEqual(outline.skipped, [titled[0].id, titled[1].id, titled[4].id]);
    assert.equal(selectNavigableSectionId(buildSectionOutline(titled, outline), null), titled[2].id, "a new paper starts at its abstract");
    const late = [section(1, "Overview", "a"), section(2, "Data", "b"), section(3, "Model", "c"), section(4, "Results", "d"), section(5, "Abstract of the survey", "e")];
    assert.deepEqual(defaultSectionOutline(late).skipped, [], "an abstract deep in the document marks no title page");
  });

  it("keeps front matter that is long, mentions an abstract, or is all there is to learn (T0113)", () => {
    const long = section(0, "Front matter", "We study filters. ".repeat(40));
    assert.equal(defaultSectionOutline([long, ...paper]).skipped.includes(long.id), false);
    const abstract = section(0, "Front matter", "Water filters. Abstract We test three filters on river water.");
    assert.equal(defaultSectionOutline([abstract, ...paper]).skipped.includes(abstract.id), false);
    const only = section(0, "Front matter", "A short note.");
    assert.deepEqual(defaultSectionOutline([only, section(1, "References")]).skipped, [section(1, "References").id]);
    assert.deepEqual(defaultSectionOutline([only]).skipped, []);
  });

  it("includes every section when saved progress has no outline", () => {
    const legacy: unknown = { sectionId: ids[2], pdfPage: 3, sections: {} };
    const parsed = WorkspaceProgressSchema.parse(legacy);
    assert.equal(parsed.outline, undefined);
    const entries = buildSectionOutline(paper, parsed.outline);
    assert.equal(navigableSections(entries).length, paper.length);
    assert.deepEqual(entries.map(({ section }) => section.id), ids);
    assert.equal(progressMatchesPaper(parsed, paper), true);
    assert.equal(selectNavigableSectionId(entries, parsed.sectionId), ids[2]);
  });

  it("validates the stored outline shape", () => {
    const valid: unknown = { sectionId: null, pdfPage: 1, sections: {}, outline: { reviewed: true, skipped: [ids[6]], mergedWithPrevious: [ids[3]] } };
    assert.equal(WorkspaceProgressSchema.safeParse(valid).success, true);
    for (const outline of [{ reviewed: true, skipped: [] }, { reviewed: "yes", skipped: [], mergedWithPrevious: [] }, { reviewed: true, skipped: [""], mergedWithPrevious: [] }, { reviewed: true, skipped: [], mergedWithPrevious: [], extra: 1 }]) {
      assert.equal(WorkspaceProgressSchema.safeParse({ sectionId: null, pdfPage: 1, sections: {}, outline }).success, false, JSON.stringify(outline));
    }
  });

  it("marks the outline reviewed without changing choices", () => {
    assert.deepEqual(markOutlineReviewed(defaultSectionOutline(paper)), { ...defaultSectionOutline(paper), reviewed: true });
    assert.deepEqual(markOutlineReviewed(undefined), { reviewed: true, skipped: [], mergedWithPrevious: [] });
  });
});

describe("skipping and including", () => {
  it("skips and includes any section and keeps the stored order deterministic", () => {
    let outline = defaultSectionOutline(paper);
    outline = setOutlineEntrySkipped(paper, outline, ids[0], true);
    assert.deepEqual(outline.skipped, [ids[0], ids[4], ids[5], ids[6]]);
    outline = setOutlineEntrySkipped(paper, outline, ids[6], false);
    assert.deepEqual(outline.skipped, [ids[0], ids[4], ids[5]]);
    assert.deepEqual(navigableSections(buildSectionOutline(paper, outline)).map(({ title }) => title), ["Introduction", "Methods", "Results", "References"]);
  });

  it("never skips the last included section", () => {
    let outline = defaultSectionOutline(paper);
    for (const id of ids.slice(0, 3)) outline = setOutlineEntrySkipped(paper, outline, id, true);
    assert.equal(navigableSections(buildSectionOutline(paper, outline)).length, 1);
    assert.deepEqual(setOutlineEntrySkipped(paper, outline, ids[3], true), outline);
  });

  it("starts outline state from all-included for legacy progress", () => {
    assert.deepEqual(setOutlineEntrySkipped(paper, undefined, ids[6], true), { reviewed: true, skipped: [ids[6]], mergedWithPrevious: [] });
  });

  it("ignores unknown section ids", () => {
    const outline = defaultSectionOutline(paper);
    assert.deepEqual(setOutlineEntrySkipped(paper, outline, "section-99-missing", true), outline);
    assert.deepEqual(mergeOutlineEntryIntoPrevious(paper, outline, "section-99-missing"), outline);
    assert.deepEqual(unmergeOutlineEntry(paper, outline, ids[2]), outline);
  });
});

describe("merging with the previous section", () => {
  it("gives merged runs a stable derived id and keeps unmerged ids unchanged", () => {
    const outline = mergeOutlineEntryIntoPrevious(paper, defaultSectionOutline(paper), ids[3]);
    const entries = buildSectionOutline(paper, outline);
    assert.deepEqual(entries.map(({ section }) => section.id), [ids[0], ids[1], "merged-3-4", ids[4], ids[5], ids[6]]);
    const merged = entries[2];
    assert.equal(merged.merged, true);
    assert.deepEqual(merged.memberIds, [ids[2], ids[3]]);
    assert.equal(merged.section.title, "Methods + Results");
    assert.equal(merged.section.order, 3);
    assert.equal(merged.section.content, `${paper[2].content}\n\nResults\n\n${paper[3].content}`);
    // Merging is deterministic, so the id is the same however often it is rebuilt.
    assert.equal(buildSectionOutline(paper, outline)[2].section.id, "merged-3-4");
  });

  it("extends a merged run and unmerges it back to the original sections", () => {
    let outline = mergeOutlineEntryIntoPrevious(paper, defaultSectionOutline(paper), ids[2]);
    outline = mergeOutlineEntryIntoPrevious(paper, outline, ids[3]);
    assert.deepEqual(outline.mergedWithPrevious, [ids[2], ids[3]]);
    const entries = buildSectionOutline(paper, outline);
    assert.equal(entries[1].section.id, "merged-2-4");
    assert.equal(entries[1].section.title, "Introduction + Methods + Results");
    outline = unmergeOutlineEntry(paper, outline, "merged-2-4");
    assert.deepEqual(outline, defaultSectionOutline(paper));
    assert.deepEqual(buildSectionOutline(paper, outline).map(({ section }) => section.id), ids);
  });

  it("merges two existing runs when the second run joins the first", () => {
    let outline = mergeOutlineEntryIntoPrevious(paper, undefined, ids[1]);
    outline = mergeOutlineEntryIntoPrevious(paper, outline, ids[3]);
    assert.deepEqual(buildSectionOutline(paper, outline).map(({ section }) => section.id).slice(0, 2), ["merged-1-2", "merged-3-4"]);
    outline = mergeOutlineEntryIntoPrevious(paper, outline, "merged-3-4");
    assert.equal(buildSectionOutline(paper, outline)[0].section.id, "merged-1-4");
  });

  it("only merges rows that are both included, and never the first row", () => {
    const outline = defaultSectionOutline(paper);
    const entries = buildSectionOutline(paper, outline);
    assert.equal(canMergeIntoPrevious(entries, 0), false);
    assert.equal(canMergeIntoPrevious(entries, 1), true);
    assert.equal(canMergeIntoPrevious(entries, 4), false, "skipped Acknowledgments");
    assert.equal(canMergeIntoPrevious(entries, 5), false, "previous row skipped");
    assert.deepEqual(mergeOutlineEntryIntoPrevious(paper, outline, ids[0]), outline);
    assert.deepEqual(mergeOutlineEntryIntoPrevious(paper, outline, ids[4]), outline);
  });

  it("skips and includes a merged run as a whole, and its sections keep that state when unmerged", () => {
    let outline = mergeOutlineEntryIntoPrevious(paper, defaultSectionOutline(paper), ids[3]);
    outline = setOutlineEntrySkipped(paper, outline, "merged-3-4", true);
    assert.deepEqual(outline.skipped, [ids[2], ids[3], ids[4], ids[5], ids[6]]);
    assert.equal(buildSectionOutline(paper, outline)[2].skipped, true);
    outline = unmergeOutlineEntry(paper, outline, "merged-3-4");
    assert.deepEqual(outline.skipped, [ids[2], ids[3], ids[4], ids[5], ids[6]]);
    assert.deepEqual(outline.mergedWithPrevious, []);
  });

  it("keeps progress valid for merged runs, including after they are unmerged", () => {
    const outline = mergeOutlineEntryIntoPrevious(paper, defaultSectionOutline(paper), ids[3]);
    const progress: WorkspaceProgress = { ...emptyWorkspaceProgress(), outline, sectionId: "merged-3-4", sections: { "merged-3-4": { stage: "READING", questionIndex: 0, activeView: "guide", guideId: null, questionSetId: null, answers: {} } } };
    assert.equal(progressMatchesPaper(progress, paper), true);
    assert.equal(progressMatchesPaper({ ...progress, outline: unmergeOutlineEntry(paper, outline, "merged-3-4") }, paper), true);
    assert.equal(progressMatchesPaper({ ...progress, sectionId: "merged-4-3" }, paper), false);
    assert.equal(progressMatchesPaper({ ...progress, outline: { ...outline, skipped: ["section-99-other-paper"] } }, paper), false);
    assert.equal(progressMatchesPaper({ ...progress, sections: { "section-99-other-paper": progress.sections["merged-3-4"] } }, paper), false);
  });
});

describe("resolving learning sections on the server", () => {
  it("returns saved sections unchanged and rebuilds merged runs exactly as the outline does", () => {
    assert.deepEqual(resolveLearningSection(paper, ids[1]), paper[1]);
    const outline = mergeOutlineEntryIntoPrevious(paper, mergeOutlineEntryIntoPrevious(paper, undefined, ids[2]), ids[3]);
    const fromOutline = buildSectionOutline(paper, outline)[1].section;
    assert.deepEqual(resolveLearningSection(paper, "merged-2-4"), fromOutline);
  });

  it("rejects ids that are not a saved section or a run of two or more saved sections", () => {
    for (const id of ["merged-3-3", "merged-4-3", "merged-0-2", "merged-6-9", "merged-2", "merged-a-b", "section-99-missing", "merged-2-4 ", ""]) {
      assert.equal(resolveLearningSection(paper, id), null, id);
    }
    const gapped = [section(1, "Introduction"), section(3, "Methods")];
    assert.equal(resolveLearningSection(gapped, "merged-1-2"), null);
    assert.notEqual(resolveLearningSection(gapped, "merged-1-3"), null);
  });
});

describe("keeping the selection on an included section", () => {
  it("follows the selection into merges, out of unmerges and past skips", () => {
    const defaults = defaultSectionOutline(paper);
    const merged = mergeOutlineEntryIntoPrevious(paper, defaults, ids[3]);
    assert.equal(selectNavigableSectionId(buildSectionOutline(paper, merged), ids[3]), "merged-3-4");
    assert.equal(selectNavigableSectionId(buildSectionOutline(paper, defaults), "merged-3-4"), ids[2]);
    assert.equal(selectNavigableSectionId(buildSectionOutline(paper, setOutlineEntrySkipped(paper, defaults, ids[1], true)), ids[1]), ids[2]);
    assert.equal(selectNavigableSectionId(buildSectionOutline(paper, defaults), ids[6]), ids[0], "nothing included after References");
    assert.equal(selectNavigableSectionId(buildSectionOutline(paper, defaults), null), ids[0]);
    assert.equal(selectNavigableSectionId(buildSectionOutline(paper, defaults), "section-99-missing"), ids[0]);
  });

  it("drops skipped sections from navigation, totals and completion", () => {
    const outline = setOutlineEntrySkipped(paper, defaultSectionOutline(paper), ids[0], true);
    const navigation = navigableSections(buildSectionOutline(paper, outline));
    assert.deepEqual(navigation.map(({ title }) => title), ["Introduction", "Methods", "Results"]);
    // The paper finishes at the last included section, not at References.
    assert.equal(navigation[navigation.length - 1].id, ids[3]);
    for (const learning of navigation) assert.deepEqual(Object.keys(learning).sort(), ["content", "id", "order", "title"]);
  });
});

describe("bad split detection", () => {
  it("flags a long paper split into fewer than three sections (F013: 2 sections for 54k characters)", () => {
    const sections = [section(1, "Front matter", "x ".repeat(1_000)), section(2, "Introduction", "word ".repeat(10_400))];
    const warning = detectBadSplit(sections);
    assert.equal(warning?.reason, "few-sections");
    assert.equal(warning?.sectionCount, 2);
    assert.equal(warning?.totalWords, 11_400);
    assert.match(badSplitMessage(warning!), /only 2 sections for about 11,400 words/);
  });

  it("flags one section holding most of a long paper's text", () => {
    const sections = [section(1, "Abstract", "a ".repeat(500)), section(2, "Introduction", "b ".repeat(15_000)), section(3, "Conclusion", "c ".repeat(500))];
    const warning = detectBadSplit(sections);
    assert.equal(warning?.reason, "dominant-section");
    assert.equal(warning?.largestTitle, "Introduction");
    assert.match(badSplitMessage(warning!), /“Introduction” holds 94% of the paper’s text/);
  });

  it("does not flag short papers or balanced splits", () => {
    assert.equal(detectBadSplit([section(1, "Full text", "short ".repeat(500))]), null);
    assert.equal(detectBadSplit([]), null);
    const balanced = ["Introduction", "Methods", "Results", "Discussion"].map((title, index) => section(index + 1, title, `${title} `.repeat(2_000)));
    assert.equal(detectBadSplit(balanced), null);
  });

  it("flags a deterministic split of a long paper whose headings were not recognized", () => {
    const text = ["Introduction", "word ".repeat(3_000), "Our Approach", "word ".repeat(3_000), "Evaluation", "word ".repeat(3_000)].join("\n");
    assert.equal(detectBadSplit(splitIntoSections(text))?.reason, "few-sections");
  });
});

describe("approximate length", () => {
  it("counts words and rounds reading time to at least one minute", () => {
    assert.deepEqual(approximateLength(""), { words: 0, minutes: 1 });
    assert.deepEqual(approximateLength("  one two\nthree  "), { words: 3, minutes: 1 });
    assert.deepEqual(approximateLength("w ".repeat(1_000)), { words: 1_000, minutes: 5 });
  });
});
