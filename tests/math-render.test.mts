import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test, { mock } from "node:test";
import * as cheerio from "cheerio";
import katex from "katex";
import { KATEX_OPTIONS, MAX_LATEX_CHARS, hasMath, renderLatex, segmentMath, type MathSegment } from "../src/lib/math-render.ts";

// strict: "warn" reports LaTeX-incompatible input on the console; keep test output readable.
mock.method(console, "warn", () => undefined);

const raw = String.raw;

function rendered(latex: string, display = false): string {
  const result = renderLatex(latex, display);
  assert.ok(result.ok, `expected ${latex} to render`);
  return result.html;
}

/** Tags a crafted formula must never produce, in HTML or MathML. */
const FORBIDDEN_TAGS = new Set(["script", "a", "img", "image", "iframe", "object", "embed", "link", "style", "form", "input", "button", "foreignobject", "use", "base", "meta"]);
const URL_ATTRIBUTES = new Set(["href", "xlink:href", "src", "srcset", "action", "formaction", "poster", "data", "background"]);

/** Parses KaTeX's HTML and fails on anything that could run script, load a URL, or carry input-chosen markup. */
function assertInert(html: string, label: string) {
  const $ = cheerio.load(html, null, false);
  $("*").each((_, node) => {
    if (node.type !== "tag" && node.type !== "script" && node.type !== "style") return;
    const name = node.name.toLowerCase();
    assert.ok(!FORBIDDEN_TAGS.has(name), `${label}: <${name}> in output`);
    for (const [attribute, value] of Object.entries(node.attribs)) {
      const key = attribute.toLowerCase();
      assert.ok(!key.startsWith("on"), `${label}: event handler ${attribute}`);
      assert.ok(!URL_ATTRIBUTES.has(key), `${label}: URL attribute ${attribute}`);
      assert.ok(!key.startsWith("data-"), `${label}: data attribute ${attribute}`);
      assert.notEqual(key, "id", `${label}: id from input`);
      const compact = value.toLowerCase().replace(/\s+/g, "");
      assert.ok(!compact.includes("javascript:"), `${label}: javascript: in ${attribute}`);
      assert.ok(!compact.includes("url("), `${label}: url() in ${attribute}`);
      assert.ok(!compact.includes("expression("), `${label}: expression() in ${attribute}`);
      assert.ok(!compact.includes("pwned"), `${label}: input-chosen value in ${attribute}`);
    }
  });
  // Every `<` in KaTeX's output starts a tag KaTeX made; source text only ever appears escaped.
  assert.ok(!/<script/i.test(html), `${label}: raw <script`);
  assert.ok(!/<img/i.test(html), `${label}: raw <img`);
}

/** Every em length in the HTML's inline styles, which is what the browser lays out. */
function styleEms(html: string): number[] {
  return [...html.matchAll(/style="([^"]*)"/g)].flatMap((match) => [...match[1].matchAll(/(-?\d*\.?\d+)em/g)].map((em) => Math.abs(Number(em[1]))));
}

test("KaTeX runs with the G6 safe options", () => {
  assert.equal(KATEX_OPTIONS.trust, false);
  assert.equal(KATEX_OPTIONS.strict, "warn");
  assert.equal(KATEX_OPTIONS.throwOnError, true);
  assert.ok(KATEX_OPTIONS.maxSize > 0 && Number.isFinite(KATEX_OPTIONS.maxSize));
  assert.ok(KATEX_OPTIONS.maxExpand > 0 && KATEX_OPTIONS.maxExpand <= 1000);
  assert.equal(KATEX_OPTIONS.output, "htmlAndMathml");
  assert.ok(Object.isFrozen(KATEX_OPTIONS));
});

test("the inertness check itself catches what trusted KaTeX would emit", () => {
  for (const latex of [raw`\htmlId{pwned}{x}`, raw`\htmlClass{pwned}{x}`, raw`\href{https://example.invalid}{x}`, raw`\htmlData{pwned=1}{x}`]) {
    const unsafe = katex.renderToString(latex, { trust: true, strict: "ignore" });
    assert.throws(() => assertInert(unsafe, latex), latex);
  }
});

test("crafted links, URLs and images are not emitted (trust: false)", () => {
  for (const latex of [
    raw`\href{javascript:alert(1)}{x}`,
    raw`\href{ JaVaScRiPt:alert(1)}{click}`,
    raw`\href{data:text/html,<script>alert(1)</script>}{x}`,
    raw`\url{javascript:alert(1)}`,
    raw`\includegraphics{javascript:alert(1)}`,
    raw`\includegraphics[height=1em]{https://example.invalid/pwned.png}`,
  ]) {
    const result = renderLatex(latex, false);
    if (result.ok) assertInert(result.html, latex);
  }
});

test("\\htmlClass, \\htmlId, \\htmlStyle and \\htmlData add nothing from the input", () => {
  for (const latex of [
    raw`\htmlClass{pwned}{x}`,
    raw`\htmlId{pwned}{x}`,
    raw`\htmlStyle{background:url(javascript:alert(1));color:pwned}{x}`,
    raw`\htmlData{onclick=alert(1), pwned=1}{x}`,
    raw`\htmlClass{" onmouseover="alert(1)}{x}`,
  ]) {
    const result = renderLatex(latex, false);
    if (result.ok) assertInert(result.html, latex);
  }
});

test("colors cannot smuggle CSS", () => {
  for (const latex of [raw`\color{red;background:url(javascript:alert(1))}{x}`, raw`\textcolor{"onmouseover=alert(1)}{x}`, raw`\colorbox{red;x:url(pwned)}{x}`]) {
    const result = renderLatex(latex, false);
    if (result.ok) assertInert(result.html, latex);
  }
});

test("HTML in the source is escaped, never markup", () => {
  for (const latex of [raw`\text{<script>alert(1)</script>}`, raw`\verb|<img src=x onerror=alert(1)>|`, raw`\mathrm{</span><script>alert(1)</script>}`, `x < y > z & "q" '`]) {
    const result = renderLatex(latex, false);
    if (!result.ok) continue;
    assertInert(result.html, latex);
  }
  const html = rendered(raw`\text{<script>alert(1)</script>}`);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("macro-expansion bombs fail fast and fall back", () => {
  const bombs = [
    raw`\def\a{\a\a}\a`,
    raw`\def\a{xxxxxxxxxx}\def\b{\a\a\a\a\a\a\a\a\a\a}\def\c{\b\b\b\b\b\b\b\b\b\b}\c\c\c\c\c\c\c\c\c\c`,
    raw`\newcommand{\x}{\x\x}\x`,
    raw`\gdef\loop{\loop}\loop`,
  ];
  for (const latex of bombs) {
    const started = performance.now();
    assert.deepEqual(renderLatex(latex, false), { ok: false, reason: "invalid" }, latex);
    assert.ok(performance.now() - started < 1000, `${latex} took too long`);
  }
});

test("macros never leak from one formula to the next", () => {
  rendered(raw`\gdef\leak{\text{pwned}}x`);
  assert.deepEqual(renderLatex(raw`\leak`, false), { ok: false, reason: "invalid" });
});

test("huge sizes are capped", () => {
  const cap = KATEX_OPTIONS.maxSize * 2;
  for (const latex of [raw`\rule{100000em}{100000em}`, raw`\rule{1pt}{9000000pt}`, raw`\kern{1000000em}x`, raw`\mathrm{\kern999em}`, raw`\raisebox{1000em}{x}`, raw`\sqrt[\rule{0pt}{900em}]{x}`, raw`\big(\rule{1pt}{900em}\big)`]) {
    const result = renderLatex(latex, true);
    if (!result.ok) continue;
    assertInert(result.html, latex);
    const largest = Math.max(0, ...styleEms(result.html));
    assert.ok(largest <= cap, `${latex}: ${largest}em exceeds ${cap}em`);
  }
});

test("overlong LaTeX is not rendered", () => {
  assert.deepEqual(renderLatex("x+".repeat(MAX_LATEX_CHARS), false), { ok: false, reason: "too_long" });
});

test("invalid LaTeX falls back instead of throwing", () => {
  for (const latex of [raw`\frac{a}{`, raw`\undefinedcommand`, raw`x^^`, raw`\begin{matrix} a`, "}"]) {
    assert.deepEqual(renderLatex(latex, false), { ok: false, reason: "invalid" }, latex);
  }
});

test("valid LaTeX renders with its verbatim source in the MathML annotation", () => {
  const latex = raw`w_t = w_{t-1}\, p(y_t \mid x_t)`;
  const html = rendered(latex);
  const $ = cheerio.load(html, null, false);
  assert.equal($('annotation[encoding="application/x-tex"]').text(), latex);
  assert.equal($(".katex-html").attr("aria-hidden"), "true", "the visual HTML is hidden from screen readers; MathML is read");
  assertInert(html, latex);
  assert.ok(rendered(raw`\sum_{i=1}^n x_i`, true).includes("katex-display"));
});

const text = (value: string): MathSegment => ({ kind: "text", text: value });
const math = (latex: string, source: string, display = false): MathSegment => ({ kind: "math", latex, display, source });

test("segmentMath finds the delimited math the answer format uses", () => {
  assert.deepEqual(segmentMath(raw`The weight $w_t$ follows Eq. (1).`), [text("The weight "), math("w_t", "$w_t$"), text(" follows Eq. (1).")]);
  assert.deepEqual(segmentMath(raw`See $$\sum_i x_i$$ here`), [text("See "), math(raw`\sum_i x_i`, raw`$$\sum_i x_i$$`, true), text(" here")]);
  assert.deepEqual(segmentMath(raw`\(a+b\) and \[c\]`), [math("a+b", raw`\(a+b\)`), text(" and "), math("c", raw`\[c\]`, true)]);
  assert.deepEqual(segmentMath(raw`$\$5$`), [math(raw`\$5`, raw`$\$5$`)]);
  assert.deepEqual(segmentMath(raw`It costs $5 and $10. Then $$x^2$$.`), [text("It costs $5 and $10. Then "), math("x^2", "$$x^2$$", true), text(".")]);
  assert.deepEqual(segmentMath(raw`From $5 we get $x$.`), [text("From $5 we get "), math("x", "$x$"), text(".")]);
});

test("segmentMath leaves prices, escaped dollars and unclosed delimiters as prose", () => {
  for (const prose of ["It costs $5 and $10.", "Pay $ 5 $ now", raw`A literal \$ sign and \$x\$`, "Unclosed $x", "$x\ny$", "Empty $$ $$ pair", raw`Open \( only`, "Trailing $", "Costs $5, $10 and $20.", "$a $$"]) {
    assert.deepEqual(segmentMath(prose), [text(prose)], prose);
    assert.equal(hasMath(prose), false, prose);
  }
});

test("segmentMath keeps every character, so nothing is lost or rewritten", () => {
  for (const input of [raw`Mixed $a$, $$b$$, \(c\) and \[d\]; costs $5; \$e\$ and <script>alert(1)</script>.`, "", "plain", "$x$$y$"]) {
    const joined = segmentMath(input).map((segment) => segment.kind === "text" ? segment.text : segment.source).join("");
    assert.equal(joined, input);
  }
  assert.ok(hasMath("Mixed $a$"));
});

test("model text is never injected as HTML outside KaTeX's output", () => {
  const dir = new URL("../src/components/research/", import.meta.url);
  const uses = readdirSync(dir).filter((name) => /\.tsx?$/.test(name)).flatMap((name) => {
    const source = readFileSync(new URL(name, dir), "utf8");
    return [...source.matchAll(/dangerouslySetInnerHTML=\{\{\s*__html:\s*([^}]*)\}\}/g)].map((match) => `${name}: ${match[1].trim()}`);
  });
  assert.deepEqual(uses, ["math-text.tsx: rendered.html"]);
});
