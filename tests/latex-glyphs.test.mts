import assert from "node:assert/strict";
import test from "node:test";
import { latexGlyphText } from "../src/lib/latex-glyphs.ts";
import { mathToPlainText, plainTitle } from "../src/lib/math-segments.ts";

const raw = String.raw;

test("latexGlyphText reads commands as the symbols PDF text prints", () => {
  assert.equal(latexGlyphText(raw`x = \mu/T`), "x = μ/T");
  assert.equal(latexGlyphText(raw`\log \rho_0`), "log ρ_0");
  assert.equal(latexGlyphText(raw`\pi/\sqrt{2}`), "π/ {2}");
  assert.equal(latexGlyphText(raw`\Omega + \hbar`), "Ω + ħ");
});

test("mathToPlainText removes delimiters and markup from titles (F106)", () => {
  assert.equal(mathToPlainText("Iso-$μ/T$ holographic entropy"), "Iso-μ/T holographic entropy");
  assert.equal(mathToPlainText(raw`A $\mathcal{N}=4$ model at $x_c = \pi/\sqrt{2}$`), "A N=4 model at x c = π/ 2");
  assert.equal(mathToPlainText("Costs $5 and $10"), "Costs $5 and $10", "prices are not math");
  assert.equal(mathToPlainText("No math here"), "No math here");
});

test("plainTitle also reads bare commands, as the arXiv HTML parser leaves them (F106)", () => {
  assert.equal(plainTitle("II A case for an iso-\\mu/T"), "II A case for an iso-μ/T");
  assert.equal(plainTitle("Iso-$μ/T$ holographic"), "Iso-μ/T holographic");
  assert.equal(plainTitle("Plain title"), "Plain title");
});
