import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { normalizeArxivInput, parseArxivUrl } from "../src/lib/arxiv-url.ts";
import { parseArxivHtml, parseArxivMetadata } from "../src/lib/arxiv-parsers.ts";
import { readArxivSourceFiles, parseArxivSource } from "../src/lib/arxiv-source.ts";
import { ArxivError, createArxivIngestor, type ArxivStage } from "../src/lib/arxiv-ingestion.ts";
import { ResearchPaperMetadataSchema, normalizeResearchPaper, researchPaperFromPdf } from "../src/lib/research-paper.ts";
import { SelectedSectionSchema } from "../src/lib/questions.ts";

const identifier = "2401.12345v2";
const content = "We compared exposure and outcomes in a small sample. Further research should test whether these findings generalize to other populations. ".repeat(7);
const html = `<html><nav>DO NOT INCLUDE NAV</nav><article class="ltx_document"><h1>A paper</h1><section><h2>Introduction</h2><p>${content}</p><section><h3>Methods</h3><p>A formula <math alttext="E=mc^2"><mi>WRONG</mi></math>.</p><table><tr><td>Exposure</td><td>Outcome</td></tr></table><figure><figcaption>A relevant figure caption.</figcaption></figure></section></section><h2>References</h2><p>A cited study.</p><script>BAD_SCRIPT</script></article></html>`;
function atom(id = identifier) { return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/${id}</id><title>A test &amp; paper</title><summary>We compared exposure and outcomes. Further research should test generalization.</summary><published>2024-01-01T00:00:00Z</published><updated>2024-02-01T00:00:00Z</updated><author><name>A. Scientist</name></author><category term="cs.AI"/><link href="https://arxiv.org/pdf/${id}"/></entry></feed>`; }
function tar(entries: { name: string; body?: string; kind?: string }[]) {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.body ?? "");
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100); header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("        ", 148); header.write(entry.kind ?? "0", 156); header.write("ustar\0", 257);
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
    chunks.push(header, body, Buffer.alloc((512 - body.length % 512) % 512));
  }
  return Buffer.concat([...chunks, Buffer.alloc(1024)]);
}
const tex = `\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\n${content}\n\\subsection{Methods}\nThe relationship is $E=mc^2$.\n\\end{document}`;
const noWait = async () => {};
function ingestor(responses: (Response | Error)[], calls: string[] = [], stages: ArxivStage[] = []) {
  const ingest = createArxivIngestor({
    fetch: async (url, init) => { calls.push(String(url)); assert.equal(init?.redirect, "error"); const next = responses.shift(); if (next instanceof Error) throw next; if (!next) throw new Error("Unexpected fetch"); return next; },
    gate: async (operation) => operation(), sleep: noWait, log: () => {},
  });
  return { ingest: (url = `https://arxiv.org/abs/${identifier}`, signal = new AbortController().signal) => ingest(url, signal, (stage) => stages.push(stage)), calls, stages };
}

test("normalizes abstract, PDF, HTML, versions and legacy URLs without fetching user input", () => {
  for (const kind of ["abs", "pdf", "html"]) assert.equal(parseArxivUrl(`https://arxiv.org/${kind}/${identifier}?download=1#section`).versionedId, identifier);
  assert.equal(parseArxivUrl("http://www.arxiv.org/pdf/hep-th/9901001v3.pdf").version, "v3");
  assert.equal(parseArxivUrl("https://arxiv.org/abs/math.GT/0309136").id, "math.GT/0309136");
  assert.equal(parseArxivUrl("https://arxiv.org/abs/2401.12345").version, undefined);
  for (const url of ["https://arxiv.org.evil.test/abs/2401.12345", "https://arxiv.org@localhost/abs/2401.12345", "http://127.0.0.1/abs/2401.12345", "file:///etc/passwd", "https://arxiv.org:8000/abs/2401.12345", "https://arxiv.org/abs/2413.12345", "https://arxiv.org/abs/2401.12345v0", "https://arxiv.org/abs/%2e%2e/2401.12345", "https://arxiv.org/abs/2401.12345/other", "https://arxiv.org\\@evil.test/abs/2401.12345", "2401.12345"]) assert.throws(() => parseArxivUrl(url), Error, url);
});
test("normalizes forgiving arXiv input into a full URL without reinterpreting other input", () => {
  assert.equal(normalizeArxivInput(" 2401.12345 "), "https://arxiv.org/abs/2401.12345");
  assert.equal(normalizeArxivInput("arXiv:2401.12345v2"), "https://arxiv.org/abs/2401.12345v2");
  assert.equal(normalizeArxivInput("arxiv: 2401.1234"), "https://arxiv.org/abs/2401.1234");
  assert.equal(normalizeArxivInput("hep-th/9901001v3"), "https://arxiv.org/abs/hep-th/9901001v3");
  assert.equal(normalizeArxivInput("arxiv.org/pdf/2401.12345v2"), "https://arxiv.org/pdf/2401.12345v2");
  assert.equal(normalizeArxivInput("www.arxiv.org/abs/2401.12345"), "https://www.arxiv.org/abs/2401.12345");
  assert.equal(parseArxivUrl(normalizeArxivInput("2401.12345v2")).versionedId, "2401.12345v2");
  for (const input of ["https://arxiv.org/abs/2401.12345", "arxiv.org.evil.test/abs/2401.12345", "2401.12345v0", "12345", "doi:10.1000/1", ""]) {
    assert.equal(normalizeArxivInput(input), input.trim(), input);
  }
  assert.throws(() => parseArxivUrl(normalizeArxivInput("arxiv.org.evil.test/abs/2401.12345")));
  assert.throws(() => parseArxivUrl(normalizeArxivInput("2413.12345")));
});

test("validates complete matching metadata and rejects XML entities, missing records and version mismatch", () => {
  const metadata = ResearchPaperMetadataSchema.parse(parseArxivMetadata(atom(), parseArxivUrl(`https://arxiv.org/abs/${identifier}`)));
  assert.equal(metadata.title, "A test & paper"); assert.deepEqual(metadata.authors, ["A. Scientist"]); assert.deepEqual(metadata.categories, ["cs.AI"]);
  assert.throws(() => parseArxivMetadata(atom("2401.12345v1"), parseArxivUrl(`https://arxiv.org/abs/${identifier}`)));
  assert.throws(() => parseArxivMetadata("<!DOCTYPE feed><feed/>", parseArxivUrl(`https://arxiv.org/abs/${identifier}`)));
  assert.throws(() => parseArxivMetadata("<feed/>", parseArxivUrl(`https://arxiv.org/abs/${identifier}`)));
});
test("HTML preserves nested sections, math, tables, captions and references once", () => {
  const sections = parseArxivHtml(html);
  assert.deepEqual(sections.map((section) => section.title), ["Introduction", "Methods", "References"]);
  const all = sections.map((section) => section.content).join("\n");
  assert.match(all, /E=mc\^2/); assert.match(all, /Exposure \| Outcome/); assert.match(all, /A cited study/);
  assert.equal(all.split("A relevant figure caption").length, 2); assert.doesNotMatch(all, /DO NOT INCLUDE NAV|BAD_SCRIPT|WRONG/);
  assert.throws(() => parseArxivHtml("<article><h2>Abstract</h2><p>Only an abstract</p></article>"));
  assert.throws(() => parseArxivHtml("<h1>Not available</h1>"));
});
test("LaTeX supports raw, gzip, tar and multi-file sources without executing commands", () => {
  assert.match(parseArxivSource(Buffer.from(tex))[1].content, /\$E=mc\^2\$/);
  const source = tar([{ name: "main.tex", body: tex.replace(content, "\\input{sections/body}") }, { name: "sections/body.tex", body: content }]);
  assert.equal(parseArxivSource(gzipSync(source))[0].content, content.trim());
  assert.equal(parseArxivSource(gzipSync(Buffer.from(tex)))[0].title, "Introduction");
});
test("source rejects traversal, links, bad checksums, bombs, missing includes, macros and ambiguous roots", () => {
  for (const name of ["../bad.tex", "/bad.tex", "a/../../bad.tex", "C:\\bad.tex"]) assert.throws(() => readArxivSourceFiles(tar([{ name, body: tex }])));
  for (const kind of ["1", "2", "x", "L", "3"]) assert.throws(() => readArxivSourceFiles(tar([{ name: "main.tex", body: tex, kind }])));
  const corrupt = tar([{ name: "main.tex", body: tex }]); corrupt[0] = 1; assert.throws(() => readArxivSourceFiles(corrupt));
  assert.throws(() => readArxivSourceFiles(gzipSync(Buffer.alloc(21 * 1024 * 1024))));
  assert.throws(() => parseArxivSource(Buffer.from(tex.replace(content, "\\input{missing}"))));
  assert.throws(() => parseArxivSource(Buffer.from(tex.replace(content, `\\newcommand{\\foo}{bar}${content}`))));
  assert.throws(() => parseArxivSource(tar([{ name: "a.tex", body: tex }, { name: "b.tex", body: tex }])));
  assert.throws(() => parseArxivSource(tar([{ name: "main.tex", body: tex.replace(content, "\\input{main}") }])));
});
test("HTML ingestion resolves latest to exact version, normalizes sections and caches aliases", async () => {
  const service = ingestor([new Response(atom()), new Response(html)]);
  const first = await service.ingest("https://arxiv.org/abs/2401.12345");
  assert.equal(first.metadata.extractionMethod, "arxiv_html"); assert.equal(first.metadata.version, "v2");
  assert.equal(first.sections.every((section) => SelectedSectionSchema.safeParse(section).success), true);
  assert.deepEqual(service.stages, ["metadata", "html"]);
  assert.match(service.calls[1], /html\/2401\.12345v2$/);
  await service.ingest(); await service.ingest("https://arxiv.org/pdf/2401.12345"); assert.equal(service.calls.length, 2);
  first.metadata.title = "Changed by caller"; assert.equal((await service.ingest()).metadata.title, "A test & paper");
});
test("missing HTML falls back to source", async () => {
  const service = ingestor([new Response(atom()), new Response("", { status: 404 }), new Response(tex)]);
  assert.equal((await service.ingest()).metadata.extractionMethod, "arxiv_latex");
  assert.deepEqual(service.stages, ["metadata", "html", "latex"]);
});
test("unusable HTML and source fall back through the existing real PDF extractor", async () => {
  const bytes = await readFile(new URL("../fixtures/papers/sample-paper.pdf", import.meta.url));
  const service = ingestor([new Response(atom()), new Response("<article>bad</article>"), new Response("invalid archive"), new Response(bytes)]);
  const result = await service.ingest();
  assert.equal(result.metadata.extractionMethod, "pdf"); assert.equal(result.metadata.fullTextAvailable, true); assert.ok(result.text.length > 500);
});
test("missing formats and empty PDF text are explicitly abstract-only", async () => {
  const service = ingestor([new Response(atom()), new Response("", { status: 404 }), new Response("", { status: 404 }), new Response("not a PDF")]);
  const result = await service.ingest(); assert.equal(result.metadata.fullTextAvailable, false); assert.equal(result.metadata.extractionMethod, "abstract_only");
  assert.match(result.sections[0].title, /abstract-only/); assert.ok(result.metadata.warnings.length);
});
test("rate limits stop all fallback requests and preserve Retry-After cooldown", async () => {
  const service = ingestor([new Response(atom()), new Response("", { status: 429, headers: { "Retry-After": "120" } })]);
  await assert.rejects(service.ingest(), (error: unknown) => error instanceof ArxivError && error.status === 429 && error.retryAfterMs === 120_000);
  assert.equal(service.calls.length, 2);
});
test("transient failures retry with bounded exponential backoff; missing metadata does not fall back", async () => {
  const pauses: number[] = [];
  let calls = 0;
  const ingest = createArxivIngestor({ gate: async (fn) => fn(), sleep: async (ms) => { pauses.push(ms); }, fetch: async () => { calls++; throw new Error("network"); } });
  await assert.rejects(ingest(`https://arxiv.org/abs/${identifier}`, new AbortController().signal), /could not be reached/);
  assert.equal(calls, 3); assert.deepEqual(pauses, [1000, 2000]);
  const service = ingestor([new Response("<feed/>")]); await assert.rejects(service.ingest(), /metadata/); assert.equal(service.calls.length, 1);
});
test("cancellation does not fetch or produce abstract-only success", async () => {
  const controller = new AbortController(); controller.abort();
  const service = ingestor([]); await assert.rejects(service.ingest(undefined, controller.signal)); assert.equal(service.calls.length, 0);
});
test("declared and streamed metadata size limits reject without generating", async () => {
  for (const response of [new Response("small", { headers: { "Content-Length": "99999999" } }), new Response("x".repeat(2 * 1024 * 1024 + 1))]) {
    const service = ingestor([response]); await assert.rejects(service.ingest(), /size limit/); assert.equal(service.calls.length, 1);
  }
});
test("local PDF normalization preserves existing text and section identities", () => {
  const text = "Introduction\nOriginal source text.\nMethods\nA comparison.";
  const paper = researchPaperFromPdf("paper.pdf", text);
  assert.equal(paper.text, text); assert.equal(paper.sections[0].id, "section-1-introduction"); assert.equal(paper.metadata.extractionMethod, "pdf");
});

test("cache expiry revalidates unversioned links while retaining immutable version hits", async () => {
  let now = 0;
  let calls = 0;
  const responses = [atom(), html, atom("2401.12345v3"), html];
  const ingest = createArxivIngestor({ gate: async (fn) => fn(), now: () => now, fetch: async () => { calls++; return new Response(responses.shift()); } });
  const signal = new AbortController().signal;
  await ingest("https://arxiv.org/abs/2401.12345", signal);
  now = 16 * 60_000;
  assert.equal((await ingest(`https://arxiv.org/abs/${identifier}`, signal)).metadata.version, "v2");
  assert.equal(calls, 2);
  assert.equal((await ingest("https://arxiv.org/abs/2401.12345", signal)).metadata.version, "v3");
  assert.equal(calls, 4);
});
test("concurrent identical imports do not issue duplicate upstream work", async () => {
  let complete: (response: Response) => void = () => {};
  let count = 0;
  const ingest = createArxivIngestor({ gate: async (fn) => fn(), fetch: async () => { count++; return count === 1 ? new Promise<Response>((resolve) => { complete = resolve; }) : new Response(html); } });
  const signal = new AbortController().signal;
  const first = ingest(`https://arxiv.org/abs/${identifier}`, signal);
  await assert.rejects(ingest(`https://arxiv.org/pdf/${identifier}`, signal), /already being retrieved/);
  complete(new Response(atom()));
  await first; assert.equal(count, 2);
});
test("mid-request cancellation stops fallback and allows later retry", async () => {
  const controller = new AbortController();
  let count = 0;
  const ingest = createArxivIngestor({ gate: async (fn) => fn(), fetch: async () => { count++; controller.abort(); throw new Error("aborted"); } });
  await assert.rejects(ingest(`https://arxiv.org/abs/${identifier}`, controller.signal)); assert.equal(count, 1);
});

test("section titles show math as plain symbols; ids and paper text keep the source heading (F106)", () => {
  const metadata = { title: "Iso-$μ/T$ entropy", authors: ["A"], abstract: "x", categories: [], urls: [], extractionMethod: "arxiv_html" as const, fullTextAvailable: true, warnings: [] };
  const paper = normalizeResearchPaper(metadata, [{ title: "II A case for an iso-\\mu/T", content: "Body with \\mu/T kept." }, { title: "III Results at $x_c = \\pi/\\sqrt{2}$", content: "More." }]);
  assert.deepEqual(paper.sections.map((section) => section.title), ["II A case for an iso-μ/T", "III Results at x c = π/ 2"]);
  assert.equal(paper.sections[0].id, "section-1-ii-a-case-for-an-iso-mu-t", "id unchanged");
  assert.ok(paper.text.startsWith("II A case for an iso-\\mu/T\nBody with \\mu/T kept."), "text unchanged");
});

// T0117 (F165): arXiv's abstract page, as served at arxiv.org/abs/<id>, reduced to the tags the fallback reads.
function absPage(versioned = identifier, extra = "") {
  return `<!DOCTYPE html><html><head>
<meta name="citation_title" content="A test &amp; paper" />
<meta name="citation_author" content="Scientist, A." />
<meta name="citation_author" content="Researcher, B." />
<meta name="citation_date" content="2024/01/01" />
<meta name="citation_abstract" content="We compared exposure and outcomes. Further research should test generalization." />
<meta property="og:url" content="https://arxiv.org/abs/${versioned}" />${extra}
</head><body><table><tr><td class="tablecell subjects"><span class="primary-subject">Methodology (stat.ME)</span>; Applications (stat.AP)</td></tr></table></body></html>`;
}

test("an abstract page yields the same metadata the export API would (T0117)", async () => {
  const { parseArxivAbsPage } = await import("../src/lib/arxiv-parsers.ts");
  const metadata = ResearchPaperMetadataSchema.parse(parseArxivAbsPage(absPage(), parseArxivUrl("https://arxiv.org/abs/2401.12345")));
  assert.equal(metadata.arxivId, "2401.12345"); assert.equal(metadata.version, "v2");
  assert.equal(metadata.title, "A test & paper");
  assert.deepEqual(metadata.authors, ["A. Scientist", "B. Researcher"]);
  assert.match(metadata.abstract, /^We compared exposure/);
  assert.deepEqual(metadata.categories, ["stat.ME", "stat.AP"]);
  assert.equal(metadata.publishedAt, "2024-01-01T00:00:00Z");
  assert.equal(metadata.extractionMethod, "abstract_only");
  assert.throws(() => parseArxivAbsPage(absPage("2401.12345v1"), parseArxivUrl(`https://arxiv.org/abs/${identifier}`)), /match/);
  assert.throws(() => parseArxivAbsPage(absPage("2401.99999v2"), parseArxivUrl("https://arxiv.org/abs/2401.12345")), /match/);
  assert.throws(() => parseArxivAbsPage(absPage().replace(/<meta name="citation_abstract"[^>]*>/, ""), parseArxivUrl("https://arxiv.org/abs/2401.12345")), /incomplete/);
});

test("a 403 from the export API falls back to the abstract page once, then imports as usual (T0117, F165)", async () => {
  const service = ingestor([new Response("", { status: 403 }), new Response(absPage()), new Response(html)]);
  const paper = await service.ingest("https://arxiv.org/abs/2401.12345");
  assert.equal(paper.metadata.version, "v2"); assert.equal(paper.metadata.extractionMethod, "arxiv_html");
  assert.match(service.calls[0], /^https:\/\/export\.arxiv\.org\/api\/query/);
  assert.equal(service.calls[1], "https://arxiv.org/abs/2401.12345");
  assert.match(service.calls[2], /html\/2401\.12345v2$/);
  const refused = ingestor([new Response("", { status: 403 }), new Response("", { status: 403 })]);
  await assert.rejects(refused.ingest(), (error: unknown) => error instanceof ArxivError && error.code === "ACCESS_DENIED");
  assert.equal(refused.calls.length, 2);
  const limited = ingestor([new Response("", { status: 429, headers: { "Retry-After": "60" } })]);
  await assert.rejects(limited.ingest(), (error: unknown) => error instanceof ArxivError && error.code === "RATE_LIMITED");
  assert.equal(limited.calls.length, 1, "a rate limit never falls back");
});
