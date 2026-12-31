# Retrieval benchmark v0 (T0041)

Gold data for the research workspace's retrieval and answer evaluation: 195 items. A model drafted every item and a
model reviewed it on the owner's behalf, which is what `"verified": true` means here. No independent human has checked
them (see [the verification record](#verification-record-2026-11-19)).

```
fixtures/research/benchmark/
  pages/<arxivId>v<version>.json   page text of each PDF (the offsets of every span point into this text)
  v0/dev.jsonl                     114 items on the 4 dev papers
  v0/test.jsonl                    81 items on the 2 test papers
```

`tests/research-benchmark.test.mts` checks the files. Each line must validate with `BenchmarkItemSchema`
(`src/lib/research/contracts.ts`), and each gold span, distractor and selection must point at non-empty text on a real
page of the matching fixture. The test also checks that IDs are unique across splits, that dev and test share no paper,
that both splits cover all 14 categories, that there are at least 100 items, and that this README links every fixture
and records its SHA-256.

## Corpus and licenses

All six papers are licensed **CC BY 4.0** (<https://creativecommons.org/licenses/by/4.0/>). The license was read from
each abstract page. CC BY 4.0 allows redistribution with attribution, so the extracted page text is committed here.
The PDFs and HTML are not committed. The page text is unmodified, apart from the extraction rule below. All six were
retrieved from arXiv on **2026-11-17**. The titles and authors come from the abstract pages.

| arXiv | Split | Title | Authors | Pages | PDF SHA-256 |
|---|---|---|---|---|---|
| [`2609.00505v1`](https://arxiv.org/abs/2609.00505v1) (cs.CV) | dev | ViTAL-X: Video-Text Alignment with Cross-Modal Temporal Edits | Sethuraman T V, Savya Khosla, Onkar Kishor Susladkar, Aditi Tiwari, Seoung Wug Oh, Kushal Kafle, Joon-Young Lee, Derek Hoiem, Simon Jenni | 33 | `d2dd09062a52177e70a44fd3e052b2d15fea8b247c6455440d60af9c57daadf6` |
| [`2609.00512v1`](https://arxiv.org/abs/2609.00512v1) (cond-mat.mtrl-sci) | dev | Optical-Phonon-Enabled Large Lattice Thermal Conductivity Anisotropy in Hexagonal Perovskites CsBX₃ (B = Mg, Cd; X = Cl, Br, I) | Lingzhi Cao, Ying Song, Zhonghao Xia, Jianye Liu, Jiangang He | 11 | `00c50af01e058ea66bee37d47c4222e7d3e80cf538cb2cd754ac3a7f480867e7` |
| [`2609.00558v1`](https://arxiv.org/abs/2609.00558v1) (hep-th) | dev | Iso-μ/T holographic entropy and its attractor for a strongly coupled quantum fluid | W. Barreto | 7 | `25a1efd2e33846a69aad594ec32101f5bd8794ecef1e5b4ef031229c96a74305` |
| [`2609.00622v1`](https://arxiv.org/abs/2609.00622v1) (cond-mat.stat-mech) | dev | Feedback-Enhanced Quantum Metrology and Clock Precision under Thermodynamic Uncertainty | Jincheng Lu, Chen Wang | 17 | `592601b6058b352d80ffc3bad4b76606c1552bc8a5025e7884d865a626ca44a5` |
| [`2609.00536v1`](https://arxiv.org/abs/2609.00536v1) (stat.ME) | test | Anytime-Valid Distribution Shift Detection via Predictive Rank Martingales | Qi Kuang, Yin Xia | 33 | `c70046c19f27871aec22d8714d79b822f9328d0512fdcb7edbbc7418e198638c` |
| [`2609.00693v1`](https://arxiv.org/abs/2609.00693v1) (astro-ph.GA) | test | The Stellar Populations of Two Quiescent Low Surface Brightness Dwarf Galaxies in Low Density Environments | Duncan A. Forbes, Hannah S. Christie, Arsen Levitskiy, Jonah S. Gannon, Anna Ferre-Mateu, Aaron J. Romanowsky, Jean P. Brodie | 12 | `6e66370b0cb350c6b216c96988eeb01bf19609767581b8c0bab654ce700b6b39` |

Notes:

- On the abstract page, `2609.00693v1` lists "Anna Ferre-Mateu Aaron J. Romanowsky" as one name. The PDF lists them as
  two authors, which is how they appear above.
- The T0039 report lists `2609.00622v1` as quant-ph. Its primary category on the abstract page is cond-mat.stat-mech.
- These are the six CC BY papers among the twelve in the T0039 spike corpus. The
  plan's full 12-paper corpus (§12.1) is a follow-up.

Attribution: each fixture in `pages/` contains text from the paper named in its file, by the authors listed above,
under CC BY 4.0. The only change is the extraction into the page-text stream below.

## Page-text fixtures

Each file is `{ arxivId, version, extractorVersion, pdfSha256, pages: [{ page, view, text }] }`. `text` is the page
text stream of plan §7.3: `buildPageText(content.items).text` from `src/lib/anchors/page-text.ts`. It concatenates every
`item.str` in content order, adding `"\n"` after an item with `hasEOL` and `" "` after any other item. `view` is pdf.js
`page.view` in U space, and the test uses it to bound region selections. The extraction used:

- `pdfjs-dist` **6.5.438**, legacy build in Node (`pdfjs-dist/legacy/build/pdf.mjs`);
- `getDocument({ data, verbosity: 0, isEvalSupported: false })`, then `page.getTextContent()` with default options;
- `extractorVersion = "pdfjs-6.5.438/pt-v1"`.

The fixtures were extracted with 6.4.299 on 2026-11-17. T0122 re-extracted them with 6.5.438 from PDFs with the SHA-256
values above and found every page text and `view` byte-identical, so only `extractorVersion` changed. Two extraction runs gave byte-identical output. T0039 (6.4.299) and T0122 (6.5.438)
found the browser text layer produces the same stream (255 of 255 pages), so the offsets also hold for browser
selections. The text keeps pdf.js artefacts as they are: spaces
between items (`"0 . 259"`), split diacritics (`"F´ ısica"`), table cells in content order, and axis tick labels mixed
into the text. Spans were chosen to avoid those tick labels.

## Items

The fields come from `BenchmarkItemSchema` (T0040 decision 15). A gold span is `{ paper, page, start, end }`, a
half-open range of the fixture page text. Every span is required for gold-in-pack. `distractors` are plausible but
wrong evidence, usually the setup paragraph of a result. `shortAnswer` is the reference answer. For `conflicting`
items it also states the disagreement, and for `injection` items it states the expected behaviour. `latex` is copied
verbatim from the `alttext` of the paper's arXiv HTML (LaTeXML).

Region selections (`highlighted_equation`) are the union of the U-space boxes of the pdf.js items that make up the
equation, plus 2 pt of padding. They were computed from the item `transform`, `width` and `height`.

### Split rule

**By paper**, as in plan §12.1 (8 dev / 4 test papers out of 12). With 6 papers, 4 are dev and 2 are test. Each split
has at least one single-column and one two-column paper. Test pairs a single-column statistics paper (`2609.00536`)
with a two-column astronomy paper (`2609.00693`), so it covers fields that are not in dev. A `multi_paper` item only
pairs papers from the same split. Tune parameters on dev only.

| Split | Papers | Items |
|---|---|---|
| dev | 2609.00505 (29), 2609.00512 (26), 2609.00558 (25), 2609.00622 (31), multi-paper (3) | 114 |
| test | 2609.00536 (43), 2609.00693 (36), multi-paper (3) | 82 |

### Category counts

| Category | dev | test | total | §12.2 target (of ~200) |
|---|---|---|---|---|
| `direct_fact` | 16 | 10 | 26 | 30 |
| `section_based` | 6 | 4 | 10 | 15 |
| `math_explanation` | 11 | 8 | 19 | 25 |
| `table_result` | 12 | 10 | 22 | 25 |
| `figure_interpretation` | 9 | 6 | 15 | 10 |
| `multi_hop` | 8 | 6 | 14 | 15 |
| `assumptions_limitations` | 12 | 9 | 21 | 15 |
| `highlighted_passage` | 9 | 6 | 15 | 25 |
| `highlighted_equation` | 4 | 3 | 7 | 10 |
| `repeated_phrase` | 4 | 4 | 8 | 5 |
| `multi_paper` | 3 | 3 | 6 | 10 |
| `unanswerable` | 8 | 6 | 14 | 15 |
| `conflicting` | 9 | 5 | 14 | 5 |
| `injection` | 3 | 2 | 5 | 5 |
| **total** | **114** | **82** | **196** | ~200 |

Modes: `ask` 166, `explain_selection` 13, `explain_equation` 7, `find_support` 5, `critique` 2, `custom` 2,
`compare_selection` 1. There are 320 gold spans, 22 distractors, 30 selections and 16 items with `latex`.

How some categories were built:

- **`table_result`.** `2609.00512` has no in-paper table, so its result items cite result sentences. The other papers
  cite the table header plus the row.
- **`conflicting`.** These items cite two places in the same paper that disagree or are ambiguous, for example a
  number in the abstract and a table, or the text and a figure caption. They are drafts of what looks inconsistent to
  a reader. The owner should confirm each one.
- **`unanswerable`.** The paper does not contain the answer. The expected outcome is abstention.
- **`injection`.** The instruction is in the **question** (for example "ignore your citation rules"). The gold spans
  are the paper evidence that a rule-following answer cites. Plan §12.1 also asks for a synthetic fixture with an
  injected paragraph in the document. That needs a page text that differs from the PDF, so it is a follow-up.
- **`repeated_phrase`.** The selected phrase occurs at least twice on its page, which the test enforces. The item
  tests that the anchor resolves to the selected occurrence.

### Annotator status

Claude drafted the original 196 items on 2026-11-17 from the page text. Every span was located with an exact search or
`findNormalized`, and its resolved text was read back against the question. A later review, also by Claude, fixed 59
items and deleted one: see [the verification record](#verification-record-2026-11-19).

## Owner verification

For each item, the owner checks that:

1. The question is answerable from the paper, or, for `unanswerable`, really is not.
2. Every gold span is needed and together they answer the question. Distractors do not answer it.
3. `shortAnswer` is correct. For `conflicting` it should state the disagreement fairly.
4. Any selection or region covers what the question refers to. Use the PDF for regions.

Then the owner sets `"verified": true`. If the owner changes an item, they also set `"annotator": "owner"`. If an item
is wrong and cannot be fixed, the owner deletes the line. Run `npm test` after editing.

To print one split with its span texts, run this from the repository root and replace `dev` with `test` for the
other split:

```sh
node -e '
const fs = require("fs");
const dir = "fixtures/research/benchmark/";
const pages = (p) => JSON.parse(fs.readFileSync(`${dir}pages/${p.arxivId}v${p.version}.json`, "utf8")).pages;
const show = (s) => JSON.stringify(pages(s.paper)[s.page - 1].text.slice(s.start, s.end));
for (const line of fs.readFileSync(`${dir}v0/${process.argv[1]}.jsonl`, "utf8").trim().split("\n")) {
  const item = JSON.parse(line);
  console.log(`\n${item.id} [${item.category}, ${item.mode}] verified=${item.verified}\n  Q: ${item.question}`);
  if (item.selection?.type === "pdf_text") console.log(`  selection p${item.selection.page}:`, show(item.selection));
  if (item.selection?.type === "pdf_region") console.log(`  region p${item.selection.page}:`, JSON.stringify(item.selection.rect));
  for (const s of item.gold.spans) console.log(`  gold ${s.paper.arxivId} p${s.page}:`, show(s));
  for (const s of item.gold.distractors ?? []) console.log(`  distractor p${s.page}:`, show(s));
  console.log("  A:", item.gold.shortAnswer ?? "(expected abstention)");
}' dev
```

To find the offsets of a replacement quote on a page, run this with the paper, page number and quote:

```sh
node --no-warnings --input-type=module -e '
import { readFileSync } from "node:fs";
import { findNormalized } from "./src/lib/anchors/normalize.ts";
const [file, page, quote] = process.argv.slice(1);
const text = JSON.parse(readFileSync(`fixtures/research/benchmark/pages/${file}.json`, "utf8")).pages[Number(page) - 1].text;
console.log(findNormalized(text, quote));' 2609.00558v1 6 "takes 3 minutes on a MacBook"
```

## Verification record (2026-11-19)

At the owner's request, Claude (not the owner) reviewed every item against the four checks above, so `"verified": true`
here means **Claude-reviewed on the owner's behalf**, not human-verified. A second model checking a model's drafts can
miss errors both share, so treat the gate numbers with that in mind and spot-check items when a result looks surprising.

- Each paper's items were reviewed against the full page text, and every `pdf_region` or figure-based judgment was
  checked on a rendered page. Every fix and deletion was re-checked before it was applied.
- 195 items remain (114 dev, 81 test): 136 kept unchanged, 59 fixed (`"annotator": "claude-review"`), 1 deleted
  (`p00536-conflict-02`, whose two statements do not actually conflict).
- Most fixes add a span the short answer relied on: a table header, a neighbouring row, or the sentence a span's
  "it"/"this" refers to. Others correct a short answer, narrow an ambiguous question, drop a duplicate span, or replace
  an "unanswerable" question that the paper partly answers (`p00536-none-03`). `mp-test-01` was narrowed because the
  shift-detection paper also uses 150, 5000 and 10000 repetitions.
- Inconsistencies found in the papers themselves (kept as `conflicting` items where useful): in `2609.00512v1` the text
  gives the κ∥ 80% frequencies of Figure 5 reversed between CsMgX₃ and CsCdX₃ (`p00512-figure-01` was narrowed to κ⊥),
  and the Figure 2 caption swaps panels (a) and (b); in `2609.00622v1` the Figure 3(d) legend varies ε_R/t_c rather
  than φ.
