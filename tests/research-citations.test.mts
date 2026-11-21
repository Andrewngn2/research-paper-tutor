import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  AnswerMessageSchema, CanonicalDocumentSchema, CitationResultSchema, EvidencePackSchema, ResearchAnswerSchema,
  type CanonicalDocument, type EvidenceItem, type EvidencePack, type ResearchAnswer,
} from "../src/lib/research/contracts.ts";
import { checkCitation, latexFragments, locateCitation, numberKey, supportVerified, verifyResearchAnswer } from "../src/lib/research/citations.ts";

const FIXTURES = new URL("../fixtures/research/contracts/", import.meta.url);
const fixture = async (name: string): Promise<unknown> => JSON.parse(await readFile(new URL(name, FIXTURES), "utf8"));

const PAPER = "11111111-1111-4111-8111-111111111111";
const OTHER_PAPER = "99999999-9999-4999-8999-999999999999";
const BUILD = "22222222-2222-4222-8222-222222222222";
const MESSAGE_ID = "44444444-4444-4444-8444-444444444444";

const askPack = EvidencePackSchema.parse(await fixture("evidence-pack.valid.ask-threshold.json"));
const equationPack = EvidencePackSchema.parse(await fixture("evidence-pack.valid.explain-equation.json"));
const document = CanonicalDocumentSchema.parse(await fixture("canonical-document.valid.synthetic-filter.json"));

function context(pack: EvidencePack, documents: CanonicalDocument[] = [document], authorized: string[] = [PAPER]) {
  return { pack, authorizedPaperVersionIds: authorized, documents, messageId: MESSAGE_ID };
}

function lookup(pack: EvidencePack, documents: CanonicalDocument[] = [document], authorized: string[] = [PAPER]) {
  return {
    items: new Map(pack.items.map((item) => [item.id, item])),
    authorized: new Set(authorized),
    documents: new Map(documents.map((entry) => [entry.build.id, entry])),
  };
}

const answer = (blocks: ResearchAnswer["blocks"], outcome: ResearchAnswer["outcome"] = "answered"): ResearchAnswer => ResearchAnswerSchema.parse({ outcome, blocks });
const claim = (text: string, ...citations: Array<[string, string]>) => ({ type: "paper_claim" as const, text, citations: citations.map(([evidenceId, quote]) => ({ evidenceId, quote })) });

test("the pipeline reproduces the T0040 delivered answer from its model answer, pack and build", async () => {
  const expected = AnswerMessageSchema.parse(await fixture("answer-message.valid.ask-threshold.json"));
  const model = ResearchAnswerSchema.parse(await fixture("research-answer.valid.ask-threshold.json"));
  const verification = verifyResearchAnswer(model, context(askPack));
  assert.deepEqual(verification.message, expected);
  assert.deepEqual(verification.rejections, [{ blockIndex: 1, evidenceId: "E9", reason: "unknown_id" }]);
  assert.equal(verification.paperClaims, 2);
  assert.equal(verification.downgradedClaims, 0);
  assert.equal(verification.needsRepair, false);
});

test("step 1: malformed citations are rejected one by one", () => {
  const cases = [
    { evidenceId: "E1", quote: "too short" },
    { evidenceId: "e1", quote: "resampling threshold is 0.10" },
    { evidenceId: "E01", quote: "resampling threshold is 0.10" },
    { evidenceId: "E1", quote: `${"resampling threshold ".repeat(25)}` },
  ];
  for (const citation of cases) {
    const { result } = checkCitation(citation, lookup(askPack));
    assert.equal(result.status, "rejected", citation.evidenceId);
    assert.equal(result.reason, "malformed", citation.evidenceId);
    assert.ok(CitationResultSchema.safeParse(result).success);
  }
});

test("step 2: unknown evidence ids and note ids are rejected as unknown_id", () => {
  assert.equal(checkCitation({ evidenceId: "E9", quote: "an invented quote that is not in the pack" }, lookup(askPack)).result.reason, "unknown_id");
  assert.equal(checkCitation({ evidenceId: "S0", quote: "resampling threshold is 0.10" }, lookup(askPack)).result.reason, "unknown_id");
  const note = checkCitation({ evidenceId: "U1", quote: "check whether the weights are normalized" }, lookup(equationPack));
  assert.equal(note.result.reason, "unknown_id");
});

test("step 2: a note id in a paper_claim is rejected and the claim is downgraded; notes cannot support interpretations either", () => {
  const verification = verifyResearchAnswer(answer([
    claim("The weights are normalized after the update.", ["U1", "check whether the weights are normalized after the update"]),
    { type: "interpretation", text: "The reader wonders about normalization.", citations: [{ evidenceId: "U1", quote: "check whether the weights are normalized" }] },
  ]), context(equationPack));
  const [first, second] = verification.message.blocks;
  assert.equal(first.type, "interpretation");
  assert.ok(first.type === "interpretation" && first.downgraded === true);
  assert.ok(first.type === "interpretation" && first.citations[0].reason === "unknown_id");
  assert.ok(second.type === "interpretation" && second.downgraded === undefined && second.citations[0].reason === "unknown_id");
  assert.equal(verification.needsRepair, true);
});

test("step 3: an item outside the authorized set is rejected and reported as a security event", () => {
  const foreign: EvidenceItem = { ...askPack.items[1], id: "E5", paperVersionId: OTHER_PAPER };
  const pack = EvidencePackSchema.parse({ ...askPack, items: [...askPack.items, foreign] });
  const verification = verifyResearchAnswer(answer([
    claim("Run A kept an effective size of 0.42.", ["E5", "run A kept an effective size of 0.42"]),
  ]), context(pack));
  const block = verification.message.blocks[0];
  assert.ok(block.type === "interpretation" && block.downgraded === true);
  assert.equal(block.citations[0].reason, "unauthorized");
  assert.equal(block.citations[0].paperVersionId, undefined);
  assert.deepEqual(verification.securityEvents, [{ type: "unauthorized_evidence", evidenceId: "E5", paperVersionId: OTHER_PAPER }]);
});

test("step 4: fabricated or paraphrased quotes are rejected; normalization differences are not", () => {
  const check = (evidenceId: string, quote: string) => checkCitation({ evidenceId, quote }, lookup(askPack)).result;
  assert.equal(check("E1", "the threshold for resampling is ten percent").reason, "quote_not_found");
  assert.equal(check("E2", "resampling threshold is 0.10 of the particle count").reason, "quote_not_found", "a real quote from another item");
  assert.equal(check("E1", ".,;:!?-()[]{}").reason, "quote_not_found", "nothing left after normalization");
  // E1 holds "ﬁlter whose resam- pling threshold is 0 . 10": ligature, hyphenation and spaced decimal all fold.
  assert.equal(check("E1", "filter whose resampling threshold is 0.10").status, "verified");
});

test("step 4: a quote must start and end on whole words, also across a line-break hyphen (F104)", () => {
  const check = (evidenceId: string, quote: string) => checkCitation({ evidenceId, quote }, lookup(askPack)).result;
  // E4 is "We did not test adaptive thresholds."
  assert.equal(check("E4", "esholds and nothing else").reason, "quote_not_found", "not in the item at all");
  assert.equal(check("E4", "did not test adaptive thresh").reason, "quote_not_found", "ends inside a word");
  assert.equal(check("E4", "e did not test adaptive").reason, "quote_not_found", "starts inside a word");
  assert.equal(check("E4", "We did not test adaptive thresholds").status, "verified");
  // E1 holds "toy ﬁlter whose resam- pling threshold": the hyphenated word is one word.
  assert.equal(check("E1", "pling threshold is 0.10 of the particle count").reason, "quote_not_found", "starts after a line-break hyphen");
  assert.equal(check("E1", "We describe a toy filter whose resam").reason, "quote_not_found", "ends before a line-break hyphen");
  assert.equal(check("E1", "resampling threshold is 0.10 of the particle count").status, "verified");
});

test("step 4: an element that continues a word split by a hyphen in the previous text element cannot be quoted from its start (F104)", () => {
  // Reading order: a paragraph ending "the en-", a figure caption, then the paragraph "ergy condition from below."
  const elements = document.elements.map((element) => {
    if (element.id === "el_000009") return { ...element, kind: "paragraph" as const, text: "The violation is not seen for the dominant en-" };
    if (element.id === "el_000010") return { ...element, kind: "figure_caption" as const, text: "FIG. 1. A synthetic figure." };
    if (element.id === "el_000011") return { ...element, text: "ergy condition from below." };
    if (element.id === "el_000012") return { ...element, text: "the energy condition holds from below." };
    return element;
  });
  const split: CanonicalDocument = { ...document, elements };
  const item = (id: string, elementId: string, text: string): EvidenceItem => ({ ...askPack.items[1], id, elementIds: [elementId], text });
  const pack: EvidencePack = { ...askPack, items: [item("E1", "el_000011", "ergy condition from below."), item("E2", "el_000012", "the energy condition holds from below.")] };
  const check = (evidenceId: string, quote: string) => checkCitation({ evidenceId, quote }, lookup(pack, [split])).result;
  assert.equal(check("E1", "ergy condition from below.").reason, "quote_not_found", "starts with the tail of en-ergy");
  assert.notEqual(check("E1", "condition from below.").status, "rejected", "starting on the next whole word is fine");
  // el_000012 follows el_000011, which ends with a full stop, so its lowercase start is a whole word.
  assert.notEqual(check("E2", "the energy condition holds").status, "rejected");
});

test("step 5: a quote crossing a line is verified with one quad per line box and context from page text", () => {
  const result = locateCitation("resampling threshold is 0.10 of the particle count", askPack.items[0], document);
  assert.equal(result.status, "verified");
  assert.deepEqual(result.anchor?.segments, [{ page: 1, start: 91, end: 145, quads: [[72, 712, 252, 722], [72, 698, 312, 708]] }]);
  assert.equal(result.anchor?.exact, "resam-\npling threshold is 0 . 10 of the particle count");
  assert.equal(result.anchor?.prefix, "bauthorwedescribeatoyfilterwhose");
  assert.equal(result.anchor?.suffix, "1introductionthefilterkeepsnpart");
  assert.ok(CitationResultSchema.safeParse(result).success);
});

test("step 5: a quote across two pages gets one segment per page and only the matched elements", () => {
  const item: EvidenceItem = { ...askPack.items[1], id: "E5", elementIds: ["el_000009", "el_000010", "el_000011"], pages: [1, 2], text: "Run ESS A 0.42 3 Results With the threshold set to 0.10" };
  const result = locateCitation("ESS A 0.42 3 Results", item, document);
  assert.equal(result.status, "verified");
  assert.deepEqual(result.elementIds, ["el_000009", "el_000010"]);
  assert.deepEqual(result.anchor?.segments.map(({ page, start, end }) => ({ page, start, end })), [{ page: 1, start: 395, end: 405 }, { page: 2, start: 0, end: 9 }]);
  assert.equal(result.page, 1);
  assert.ok(CitationResultSchema.safeParse(result).success);
});

test("step 5: element_only when page text cannot place the quote, unlocated without the build", () => {
  const table = askPack.items[2];
  // "Run: A; ESS: 0.42" is the row-serialized table text; the PDF page reads "Run ESS A 0.42".
  const serialized = locateCitation("Run: A; ESS: 0.42", table, document);
  assert.equal(serialized.status, "element_only");
  assert.deepEqual(serialized.elementIds, ["el_000008", "el_000009"]);

  const withoutLines: CanonicalDocument = { ...document, pages: document.pages.map((page) => ({ ...page, lineBoxes: [] })) };
  assert.deepEqual(locateCitation("Effective size per run", table, withoutLines), CitationResultSchema.parse({
    evidenceId: "E3", quote: "Effective size per run", status: "element_only", paperVersionId: PAPER, buildId: BUILD, elementIds: ["el_000008"],
  }));

  const missing = locateCitation("Effective size per run", table, undefined);
  assert.equal(missing.status, "unlocated");
  assert.deepEqual(missing.elementIds, table.elementIds);
  const otherBuild = locateCitation("Effective size per run", table, { ...document, build: { ...document.build, id: "55555555-5555-4555-8555-555555555555" } });
  assert.equal(otherBuild.status, "unlocated");
});

test("downgrade: a paper_claim with no surviving citation becomes a marked interpretation and keeps the rejections", () => {
  const verification = verifyResearchAnswer(answer([
    claim("The threshold is ten percent.", ["E1", "the threshold for resampling is ten percent"], ["E9", "an invented quote that is not in the pack"]),
    claim("Run A kept an effective size of 0.42.", ["E2", "run A kept an effective size of 0.42"]),
    claim("Adaptive thresholds were tested.", ["E4", "adaptive thresholds were tested well"]),
  ]), context(askPack));
  const [first, second, third] = verification.message.blocks;
  assert.ok(first.type === "interpretation" && first.downgraded === true && first.citations.length === 2);
  assert.deepEqual(first.type === "interpretation" && first.citations.map((citation) => citation.reason), ["quote_not_found", "unknown_id"]);
  assert.equal(second.type, "paper_claim");
  assert.ok(third.type === "interpretation" && third.downgraded === true);
  assert.equal(verification.paperClaims, 3);
  assert.equal(verification.downgradedClaims, 2);
  assert.equal(verification.needsRepair, true, "2 of 3 is more than half");
});

test("repair threshold: exactly half downgraded does not need a repair", () => {
  const verification = verifyResearchAnswer(answer([
    claim("The threshold is ten percent.", ["E1", "the threshold for resampling is ten percent"]),
    claim("Run A kept an effective size of 0.42.", ["E2", "run A kept an effective size of 0.42"]),
  ]), context(askPack));
  assert.equal(verification.downgradedClaims, 1);
  assert.equal(verification.needsRepair, false);
});

test("step 6: numbers absent from the cited evidence flag the block support_unverified", () => {
  const quote: [string, string] = ["E2", "run A kept an effective size of 0.42"];
  const flag = (text: string, ...citations: Array<[string, string]>) => {
    const block = verifyResearchAnswer(answer([claim(text, ...(citations.length > 0 ? citations : [quote]))]), context(askPack)).message.blocks[0];
    return block.type === "paper_claim" ? block.supportUnverified : "downgraded";
  };
  assert.equal(flag("Run A kept an effective size of 0.42."), undefined);
  assert.equal(flag("Run A kept an effective size of 0.57."), true);
  assert.equal(flag("With the threshold at 0.1, run A kept 0.42.", quote), undefined, "the cited item's text holds 0.10");
  assert.equal(flag("Run A kept 42% of its effective size.", quote), true);
  assert.equal(flag("The threshold is 0.10 of the particle count.", ["E1", "resampling threshold is 0 . 10 of the particle count"]), undefined, "the PDF's spaced decimal");
  assert.equal(flag("In E2, run A kept an effective size of 0.42.", quote), undefined, "evidence ids are not numbers");
  assert.equal(flag("Table 1 lists an effective size of 0.42 for run A.", ["E3", "Effective size per run"]), undefined, "the label and text carry 1 and 0.42");
  assert.equal(flag("Run A kept 0.42 after 5 runs.", quote), true);
  assert.equal(flag("Run A kept 0.42 in the 12th run.", quote), undefined, "ordinals are not checked, and never split into 1");
  assert.equal(flag("In section 3, run A kept 0.42.", quote), undefined, "the cited item's section path is evidence the model saw");
});

test("step 6: interpretations are checked when they cite, and uncited ones are not", () => {
  const verification = verifyResearchAnswer(answer([
    { type: "interpretation", text: "Since 0.42 exceeds 0.10, run A would not resample.", citations: [{ evidenceId: "E2", quote: "run A kept an effective size of 0.42" }] },
    { type: "interpretation", text: "Since 0.42 exceeds 0.25, run A would not resample.", citations: [{ evidenceId: "E2", quote: "run A kept an effective size of 0.42" }] },
    { type: "interpretation", text: "A threshold of 0.99 would resample constantly.", citations: [] },
  ]), context(askPack));
  const flags = verification.message.blocks.map((block) => (block.type === "interpretation" ? block.supportUnverified : "other"));
  assert.deepEqual(flags, [undefined, true, undefined]);
});

test("step 6: LaTeX must match the cited LaTeX after whitespace normalization", () => {
  const s0 = equationPack.items[0];
  const evidence = [{ quote: "𝑤𝑡 = 𝑤𝑡−1 𝑝(𝑦𝑡 | 𝑥𝑡)", item: s0 }];
  assert.equal(supportVerified("The update is $w_t = w_{t-1}\\, p(y_t \\mid x_t)$.", evidence), true);
  assert.equal(supportVerified("The update is $w_t=w_{t-1} p(y_t\\mid x_t)$.", evidence), true, "spacing removed");
  assert.equal(supportVerified("The update multiplies by $p(y_t \\mid x_t)$.", evidence), true, "a verbatim fragment");
  assert.equal(supportVerified("The update is $w_t = w_{t-1}^2 \\cdot p(y_t \\mid x_t)$.", evidence), false, "rewritten LaTeX");
  assert.equal(supportVerified("The update is \\(w_t = \\frac{1}{N}\\).", evidence), false);
  assert.equal(supportVerified("The weight $w_t$ is updated.", evidence), true, "a command-free fragment matches the folded PDF text");
  assert.equal(supportVerified("The weight `w_{t-1}` is reused.", evidence), true, "backtick LaTeX");
  assert.deepEqual(latexFragments("a $x$ b $$y_1$$ c \\(z\\) d \\[q\\] e `k_2` f `code`"), ["x", "y_1", "z", "q", "k_2"]);
});

test("step 6: LaTeX commands are read as the symbols PDF text prints when the cited item has no LaTeX (F107)", () => {
  const glyphItem = { ...askPack.items[0], text: "observing that x = μ/T and x c = π/ √ 2 is the critical point value, with ϵ 0 = log ρ 0", latex: undefined };
  const evidence = [{ quote: "observing that x = μ/T and x c = π/ √ 2 is the critical point value", item: glyphItem }];
  assert.equal(supportVerified("The paper defines $x = \\mu/T$.", evidence), true, "Greek command read as its letter");
  assert.equal(supportVerified("The critical value is $x_c = \\pi/ \\sqrt{2}$.", evidence), true, "structural commands dropped");
  assert.equal(supportVerified("It uses $\\epsilon_0 = \\log \\rho_0$.", evidence), true, "function names kept, ϵ folds to ε");
  assert.equal(supportVerified("The critical value is $x_c = \\pi/ \\sqrt{3}$.", evidence), false, "a changed number still fails");
  assert.equal(supportVerified("The paper defines $x = \\alpha/T$.", evidence), false, "a different letter still fails");
  assert.equal(supportVerified("It diverges as $\\infty$.", evidence), false, "nothing left to match");
  const latexItem = { ...glyphItem, latex: "x_c = \\pi/\\sqrt{2}" };
  assert.equal(supportVerified("The value is $x_c = \\frac{\\pi}{\\sqrt{2}}$.", [{ quote: evidence[0].quote, item: latexItem }]), false, "an item with LaTeX still needs a LaTeX match");
});

test("step 4: a quote whose math the model wrote as LaTeX resolves to the paper's exact text (F107)", () => {
  const source = "observing that \nx   =   μ/T   and   x c   =   π/ √ 2 is the critical point value.";
  const item = { ...askPack.items[0], text: `For every initial condition, ${source} The rest follows.`, latex: undefined, buildId: undefined };
  const pack = { ...askPack, items: [item] };
  const latexQuote = String.raw`observing that $x$ = $\mu/T$ and $x_c$ = $\pi/ \sqrt{2}$ is the critical point value.`;
  const { result } = checkCitation({ evidenceId: item.id, quote: latexQuote }, lookup(pack));
  assert.notEqual(result.status, "rejected");
  assert.equal(result.quote, source.slice(0, -1), "the shown quote is the paper's text, not the model's LaTeX (the match ends at the last letter)");
  for (const wrong of [String.raw`observing that $x = \alpha/T$ and`, String.raw`that $x$ = $\mu/T$ and $x_c$ = $\pi/ \sqrt{3}$ is the`, String.raw`bserving that $x$ = $\mu/T$`]) {
    assert.equal(checkCitation({ evidenceId: item.id, quote: wrong }, lookup(pack)).result.status, "rejected", wrong);
  }
});

test("numberKey unifies equal decimals and thousands separators", () => {
  assert.equal(numberKey("0.10"), numberKey("0.1"));
  assert.equal(numberKey("1,000"), numberKey("1000"));
  assert.equal(numberKey("0 . 10"), numberKey("0.10"));
  assert.notEqual(numberKey("0.42"), numberKey("42"));
  assert.equal(numberKey("1.2.3"), "1.2.3");
});

test("user_note_ref keeps only note ids in the pack and becomes an interpretation without any", () => {
  const verification = verifyResearchAnswer(answer([
    { type: "user_note_ref", text: "Your note asks about normalization.", noteIds: ["U1", "U1", "E1", "U7"] },
    { type: "user_note_ref", text: "Your other note.", noteIds: ["U4"] },
    { type: "background", text: "Weights are often normalized to sum to one." },
    { type: "uncertainty", text: "The paper does not say whether it normalizes." },
  ]), context(equationPack));
  assert.deepEqual(verification.message.blocks, [
    { type: "user_note_ref", text: "Your note asks about normalization.", noteIds: ["U1"] },
    { type: "interpretation", text: "Your other note.", citations: [] },
    { type: "background", text: "Weights are often normalized to sum to one." },
    { type: "uncertainty", text: "The paper does not say whether it normalizes." },
  ]);
});

test("insufficient_evidence answers pass through with their outcome", () => {
  const verification = verifyResearchAnswer(answer([{ type: "uncertainty", text: "The supplied passages do not name a dataset." }], "insufficient_evidence"), context(askPack));
  assert.equal(verification.message.outcome, "insufficient_evidence");
  assert.equal(verification.paperClaims, 0);
  assert.equal(verification.needsRepair, false);
});
