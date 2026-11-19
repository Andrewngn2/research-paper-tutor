# LaTeXML HTML excerpts (T0055)

Trimmed arXiv HTML (LaTeXML) pages for `tests/document-html-layer.test.mts`, which tests the structure layer in
`src/lib/document/html-layer.ts`. The test also checks that this README links every fixture and records its SHA-256.

## Source and license

Five of the six benchmark papers (`fixtures/research/benchmark/README.md`) are used. All are licensed **CC BY 4.0**
(<https://creativecommons.org/licenses/by/4.0/>); the license comes from the benchmark README, which read it from each
abstract page on 2026-11-17. CC BY 4.0 allows redistribution of adapted excerpts with attribution.

The version-exact pages `https://arxiv.org/html/<id>v<N>` (never ar5iv) were downloaded on **2026-11-18**, one at a
time with 4 s between requests and a generic User-Agent. All six returned HTML (status 200). The full pages are kept
only in the git-ignored `.eval-cache/t0055-html/` and are not committed. `2609.00512v1` was downloaded but not
excerpted: the other five already cover every structure the tests need.

| Fixture | Paper | Authors | Full page SHA-256 (not committed) | Excerpt bytes | Excerpt SHA-256 |
|---|---|---|---|---|---|
| [`2609.00505v1.html`](https://arxiv.org/html/2609.00505v1) | ViTAL-X: Video-Text Alignment with Cross-Modal Temporal Edits | Sethuraman T V, Savya Khosla, Onkar Kishor Susladkar, Aditi Tiwari, Seoung Wug Oh, Kushal Kafle, Joon-Young Lee, Derek Hoiem, Simon Jenni | `ce12d496039060a205e53d246ffda959e80eff09400f2e55968f3a5b3384bfd3` | 44,947 | `f182d0e9503134edad97cc62a40d2ac05ac53699bea78426af40e4ff8db6355b` |
| [`2609.00536v1.html`](https://arxiv.org/html/2609.00536v1) | Anytime-Valid Distribution Shift Detection via Predictive Rank Martingales | Qi Kuang, Yin Xia | `fd4128fcb2211a1ccd498d3d85632c5078fa2fc4e7b0836fd29b3c0f7a6d0c32` | 51,424 | `52f53dfc58715137386323cbff74788e814415bcaa12df6757e20210321f310d` |
| [`2609.00558v1.html`](https://arxiv.org/html/2609.00558v1) | Iso-μ/T holographic entropy and its attractor for a strongly coupled quantum fluid | W. Barreto | `2d1e3ff0baadbd580a38af702d57d84703ca820aff24cf7a9e8b884545754f30` | 32,799 | `f47569e371d03c77125284fbf74e76a3a81407ac88ccab1c10b141bc3b437413` |
| [`2609.00622v1.html`](https://arxiv.org/html/2609.00622v1) | Feedback-Enhanced Quantum Metrology and Clock Precision under Thermodynamic Uncertainty | Jincheng Lu, Chen Wang | `112dba1e587a2d5f203996930fa4f9e453201d2d88563267fb473afd69b5dcee` | 30,974 | `7ffc25b55a2d78e0fb7df1cefc4742375d5e84bd0aa1fbfbd70c64d31ca0a60b` |
| [`2609.00693v1.html`](https://arxiv.org/html/2609.00693v1) | The Stellar Populations of Two Quiescent Low Surface Brightness Dwarf Galaxies in Low Density Environments | Duncan A. Forbes, Hannah S. Christie, Arsen Levitskiy, Jonah S. Gannon, Anna Ferre-Mateu, Aaron J. Romanowsky, Jean P. Brodie | `bbbdefeab65fee8eee5d4afa4ef55a4666a6c566e7723991fd709e8adeaf40e6` | 41,835 | `a5d7299bf5286db0b809df804795875d40a3ff6f9fc6fe587f6f84fbcf0db184` |

Attribution: each fixture contains an excerpt of the named paper, by the authors listed above, from its arXiv HTML
rendering, under CC BY 4.0. The excerpt was changed only as described below.

## How the excerpts were made

A one-off script (not committed) parsed each page with cheerio and parse5 source locations and wrote:

1. A new minimal wrapper: `<!DOCTYPE html>`, an HTML comment naming the source and license, a `<head>` with only
   `<meta charset>` and the page `<title>`, and `div.ltx_page_main > div.ltx_page_content`. arXiv's site chrome
   (scripts, stylesheets, banner, header, footer, table of contents) is not included.
2. The original `article.ltx_document` start and end tags, and inside them, **verbatim byte slices** of the kept
   nodes below. Each ancestor of a kept node is kept as its own start tag, its heading (`.ltx_title` child) and its end
   tag, so section nesting is unchanged. Slices are joined with a newline.
3. The bibliography entries (`li.ltx_bibitem`) cited from the kept content, so citations resolve.

The script checked that every `alttext="…"` in each excerpt occurs byte for byte in the full page. Anchors to parts
of the paper that were left out stay in the excerpt and are counted as unresolved by the layer.

| Fixture | Kept nodes | Covers |
|---|---|---|
| `2609.00505v1` | title, authors, abstract; `S1.F1`, `S1.p1`, `S1.p3`, `S1.p5` (itemize); `S4.SS4.p1`, `S4.T6`, `S4.SS4.p3`, `S4.F4`, `S4.SS4.p4` | table with a multirow/multicolumn header (Table 6), figures and captions, list items, numeric citations, nested section paths |
| `2609.00536v1` | title, authors (`\thanks` note), abstract; `S2.p1`, `S2.SS2` (Theorem 2.1 with three display equations), `S2.SS5.p4`, `alg1` (Algorithm 1), `A1.SS2` (a proof), `A2.SS3` (table with `thead`) | theorem-like blocks, run-in titles, proofs, algorithm listing and caption, equations, author-year citations, appendix headings |
| `2609.00558v1` | title, authors, dates, abstract; `S1.p5` (two display equations), `S1.tab1` (uncaptioned table with math header cells) | math-only table cells (cell LaTeX), a table without caption, revtex front matter |
| `2609.00622v1` | title, authors, abstract; `p5`, `S0.F1`, `p6` (aligned equation group (1)), `p7`, `p8` (equation (2)) | equation-heavy letter-style main text without sections, an aligned multi-row equation, cross-references to equations, figure |
| `2609.00693v1` | title, publication notes, authors (`\thanks` note), abstract, keywords; `S2.F1`, `S2.SS3` (figures, table with `thead`/row headers, a footnote), `S3.SS2.p2`, `S3.F5` (figure with panels) | footnotes, figure panels, table headers, author-year citations, cross-references to figures and tables |
