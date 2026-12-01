import assert from "node:assert/strict";
import test from "node:test";
import { passageSegments, type PassageSegment } from "../src/lib/passage-math.ts";

// Exactly what parseArxivHtml stores for arXiv 1706.03762v7 (checked against the live HTML on 2026-11-30).
const OPTIMIZER = "We used the Adam optimizer [20] with \\beta_{1}=0.9, \\beta_{2}=0.98 and \\epsilon=10^{-9}. We varied the learning rate over the course of training, according to the formula:\n\n | \n | lrate=d_{\\text{model}}^{-0.5}\\cdot\\min({step\\_num}^{-0.5},{step\\_num}\\cdot{warmup\\_steps}^{-1.5})\n | \n | (3)\n\nThis corresponds to increasing the learning rate linearly for the first warmup\\_steps training steps, and decreasing it thereafter proportionally to the inverse square root of the step number. We used warmup\\_steps=4000.";
const ATTENTION = "We call our particular attention \"Scaled Dot-Product Attention\" (Figure 2). The input consists of queries and keys of dimension d_{k}, and values of dimension d_{v}. We compute the dot products of the query with all keys, divide each by \\sqrt{d_{k}}, and apply a softmax function to obtain the weights on the values.\n\nIn practice, we compute the attention function on a set of queries simultaneously, packed together into a matrix Q. The keys and values are also packed together into matrices K and V. We compute the matrix of outputs as:\n\n | \n | \\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(\\frac{QK^{T}}{\\sqrt{d_{k}}})V\n | \n | (1)\n\nThe two most commonly used attention functions are additive attention [2], and dot-product (multiplicative) attention.";

const sourceOf = (segment: PassageSegment) => segment.kind === "text" ? segment.text : segment.source;
const math = (segments: PassageSegment[]) => segments.filter((segment) => segment.kind === "math");

test("joining every segment gives the stored text back exactly", () => {
  for (const text of [OPTIMIZER, ATTENTION, "", "Plain prose with no math at all.", "Costs $5 and $10.", "A | B\n | 1 | 2"]) {
    assert.equal(passageSegments(text).map(sourceOf).join(""), text);
  }
});

test("bare inline LaTeX in prose becomes inline math, without its punctuation", () => {
  const inline = math(passageSegments(OPTIMIZER)).filter((segment) => !segment.display).map((segment) => segment.latex);
  assert.deepEqual(inline, ["\\beta_{1}=0.9", "\\beta_{2}=0.98", "\\epsilon=10^{-9}", "warmup\\_steps", "warmup\\_steps=4000"]);
  const attention = math(passageSegments(ATTENTION)).filter((segment) => !segment.display).map((segment) => segment.latex);
  assert.deepEqual(attention, ["d_{k}", "d_{v}", "\\sqrt{d_{k}}"]);
});

test("a LaTeXML equation table becomes one display formula with its number", () => {
  const display = math(passageSegments(OPTIMIZER)).filter((segment) => segment.display);
  assert.equal(display.length, 1);
  assert.equal(display[0].latex, "lrate=d_{\\text{model}}^{-0.5}\\cdot\\min({step\\_num}^{-0.5},{step\\_num}\\cdot{warmup\\_steps}^{-1.5})");
  assert.equal(display[0].label, "(3)");
  assert.equal(display[0].source, " | \n | lrate=d_{\\text{model}}^{-0.5}\\cdot\\min({step\\_num}^{-0.5},{step\\_num}\\cdot{warmup\\_steps}^{-1.5})\n | \n | (3)");
  const one = math(passageSegments(ATTENTION)).find((segment) => segment.display);
  assert.equal(one?.latex, "\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(\\frac{QK^{T}}{\\sqrt{d_{k}}})V");
  assert.equal(one?.label, "(1)");
});

test("an unnumbered equation and a multi-cell row are joined into one formula", () => {
  const [unnumbered] = math(passageSegments("Then:\n | \n | a+b=c\n | \nDone."));
  assert.deepEqual({ latex: unnumbered.latex, display: unnumbered.display, label: unnumbered.label }, { latex: "a+b=c", display: true, label: null });
  const [aligned] = math(passageSegments(" | \\displaystyle x\n | \\displaystyle=y^{2}\n | (4)"));
  assert.equal(aligned.latex, "\\displaystyle x \\displaystyle=y^{2}");
  assert.equal(aligned.label, "(4)");
});

test("data tables and prose without math stay text", () => {
  const table = "Table 1:\n | Layer Type | Complexity per Layer\n | Self-Attention | O(n^{2}\\cdot d)\n | Recurrent | O(n\\cdot d^{2})";
  assert.equal(math(passageSegments(table)).filter((segment) => segment.display).length, 0, "word cells mean a data table");
  assert.deepEqual(math(passageSegments(table)).map((segment) => segment.latex), ["O(n^{2}\\cdot d)", "O(n\\cdot d^{2})"], "its formulas still render inline");
  assert.equal(math(passageSegments("BLEU | 28.4\n | 41.8")).length, 0);
  for (const prose of ["The file_name and a^b stay as written.", "See C:\\ (a drive).", "Costs $5 and $10.", "x + y = z"]) {
    assert.equal(math(passageSegments(prose)).length, 0, prose);
  }
});

test("delimited math still renders, and math inside parentheses keeps its brackets outside", () => {
  const delimited = math(passageSegments("Energy $E=mc^{2}$ and \\(a_{1}\\) here."));
  assert.deepEqual(delimited.map((segment) => [segment.latex, segment.source]), [["E=mc^{2}", "$E=mc^{2}$"], ["a_{1}", "\\(a_{1}\\)"]]);
  const wrapped = math(passageSegments("the scaling factor (\\frac{1}{\\sqrt{d_{k}}})."));
  assert.equal(wrapped[0].latex, "\\frac{1}{\\sqrt{d_{k}}}");
  const balanced = math(passageSegments("O(n^{2}\\cdot d), then"));
  assert.equal(balanced[0].latex, "O(n^{2}\\cdot d)", "a formula's own parentheses stay in it");
});
