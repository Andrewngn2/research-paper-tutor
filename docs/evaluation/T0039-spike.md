# T0039 — Parser, alignment and text-layer spike (measured)

**Ticket:** T0039 (plan §5.5, §5.6, §7.3, §16). **Branch:** `codex/t0039-research-spike`, from `main` @ `096d7fd`. **Run:** 2026-11-17.
**Environment:** `pdfjs-dist` 6.4.299 (Node legacy build on the server side, modern build in the browser), Node 24.21.0 on macOS, and the Claude desktop app's built-in Chromium 156 for the browser harness. Timings are from one laptop, not Vercel.

## Decisions

- **ADR-01 (parsing): GO** for pdf.js geometry plus arXiv HTML structure, aligned, with the PDF-only fallback. A prototype aligner located 97–99.8% of HTML body text in the pdf.js page text on all 12 papers. Equation numbers located 276 of 276. The browser text layer and the server page text matched on every page. ADR-01's reconsideration condition (more than 25% of papers without HTML) did not occur: all 12 papers had HTML.
- **G1 (PDF delivery): GO as written.** pdf.js in the browser loads `arxiv.org/pdf/<id>vN` cross-origin. It downloads the whole file, because arXiv does not expose its range headers. Supabase signed URLs honor `Range`. 7 of the 12 sample papers have a CC license, so their stored copies can be served; the other 5 load from arXiv.
- **Schema:** no blocker for T0040. Seven contract changes are listed at the end.

## Corpus

Twelve papers: one from each of eleven arXiv categories (submitted 2026-09-01 onward, chosen for layout variety), plus `1706.03762v7` as an older paper. Each paper's PDF, HTML (`arxiv.org/html/<id>`) and abstract page were downloaded to a local scratch folder. None of them are committed. Licenses were read from each abstract page.

| Paper | Field | License | Layout (visual) | Pages | PDF MB | HTML KB |
|---|---|---|---|---|---|---|
| `1706.03762v7` | cs.CL, 2017 | arXiv non-exclusive | single | 15 | 2.22 | 189 |
| `2609.00504v1` | cs.LG | arXiv non-exclusive | single | 54 | 1.04 | 1531 |
| `2609.00505v1` | cs.CV | CC BY 4.0 | single | 33 | 6.99 | 525 |
| `2609.00512v1` | cond-mat | CC BY 4.0 | two | 11 | 4.65 | 211 |
| `2609.00515v1` | cs.CL | arXiv non-exclusive | two | 21 | 3.26 | 344 |
| `2609.00536v1` | stat.ME | CC BY 4.0 | single | 33 | 0.83 | 774 |
| `2609.00558v1` | hep-th | CC BY 4.0 | two | 7 | 4.37 | 137 |
| `2609.00559v1` | eess.SP | arXiv non-exclusive | two | 6 | 0.24 | 245 |
| `2609.00619v1` | cs.RO | CC BY-NC-ND 4.0 | two | 11 | 15.50 | 178 |
| `2609.00622v1` | cond-mat.stat-mech (in the quant-ph listing) | CC BY 4.0 | two, single-column supplement | 17 | 1.22 | 463 |
| `2609.00690v1` | math.PR | arXiv non-exclusive | single | 35 | 0.47 | 978 |
| `2609.00693v1` | astro-ph.GA | CC BY 4.0 | two | 12 | 5.88 | 287 |

All 12 have LaTeXML HTML with no `ltx_ERROR` nodes. That includes the 2017 paper, which arXiv has converted retroactively. No page is rotated.

## Results by question

### 1. pdf.js reading order on two-column pages

**Measured: pdf.js content order reads body text column by column on every two-column page.** Seven papers are two-column, with 58 detected two-column pages.

- **Column-run signatures:** 53 of the 58 pages read as left column then right column, sometimes after a full-width title block.
- **The other five pages, inspected by hand:**
  - Three have a full-width break: a section end, a wide equation, or the start of the reference list. pdf.js reads left then right above the break, then left then right below it, which is correct.
  - One is a vector figure whose embedded labels interleave (`2609.00619v1`, page 3).
  - One is a table read row by row across columns (`2609.00693v1`, page 5).
- **Line-order inversion rate:** the median per paper is 0 to 0.012 against geometric column order. The nonzero values come from those figure and table pages.
- **Alignment cross-check:** the aligner below follows the HTML's logical order with a forward-only cursor. Only 10 of 2,784 elements were found behind the cursor (9 in `1706.03762v7`, 1 in `2609.00504v1`); these 10 were not examined individually.

**Detector caveat.** The first column detector called single-column math pages two-column, because pdf.js ends a "line" mid-row around display math. It now also requires that lines crossing the page middle hold at most 20% of a page's characters. After this rule, its layout calls match the first-page thumbnails for all 12 papers. Supplement pages and pages dominated by wide equations are not counted as two-column; `2609.00622v1` has 5 of 17. The plan's PDF-only builder (§5.6) needs the same gutter rule.

**Spot-check scope.** The ticket asks for a manual check of three pages per paper. The column-run signatures cover every two-column page, and five pages were read by hand. Thirty-six full pages were not read line by line.

### 2. Browser text layer and server page text offsets

**Measured: identical on 255 of 255 pages; every sampled selection round-tripped.** The harness rendered `TextLayer` for every page of the 12 local copies. It also loaded two papers directly from arxiv.org, with the same result.

| Check | Result |
|---|---|
| `textDivs.length` equals the number of items with `str`, per page | 255 / 255 pages |
| `textDivs[i].textContent === items[i].str` mismatches | 0 |
| SHA-256 of browser page text equals the Node page text | 255 / 255 pages |
| Single-character DOM range → page offset → same character | 10,200 / 10,200 |
| Multi-item `Selection` range → `[start, end)` → same text, ignoring whitespace | 5,053 / 5,053 |

- **Correspondence:** `textDivs[i]` corresponds to the *i*-th item that has `str`, including empty strings. pdf.js creates a div for an empty item but does not attach it to the DOM, so a selection never lands on one. A `Map` from div to index is enough; no `data-item-index` attribute is needed.
- **Version:** the Node legacy build and the browser build of 6.4.299 produce byte-identical page text. `extractor_version = "pdfjs-6.4.299/pt-v1"` therefore holds across both.
- **Item cap:** pdf.js stops creating text divs after 100,000 per page. The largest page in the sample has 1,388 items.

### 3. HTML↔PDF alignment coverage (prototype)

**Measured: median body-text coverage 0.996, minimum 0.970.** Body text means paragraphs, headings and captions.

**Method.** The plan's §5.6 aligner, simplified:
- Both sides are reduced to lowercase letters and digits, with diacritics folded.
- Inline `<math>` splits an HTML element into segments. Segments under 12 characters are not searched.
- Each segment is searched exactly from a forward-only cursor, within 3,000 characters for segments under 24 characters and within 60,000 for longer ones.
- If that fails, rare 8-grams (unique in the PDF stream) are chained by longest increasing subsequence.
- Captions and references float: they are searched anywhere.

| Paper | Two-column pages detected | Median line inversion | Body coverage | All-text coverage | Elements aligned or approximate | Out-of-order elements | Equation labels located |
|---|---|---|---|---|---|---|---|
| `1706.03762v7` | 0 of 15 | — | 0.994 | 0.995 | 0.985 | 9 | 3/3 |
| `2609.00504v1` | 0 of 54 | — | 0.997 | 0.998 | 0.996 | 1 | 44/44 |
| `2609.00505v1` | 0 of 33 | — | 0.996 | 0.911 | 0.82 | 0 | none numbered |
| `2609.00512v1` | 8 of 11 | 0 | 0.992 | 0.993 | 1 | 0 | none numbered |
| `2609.00515v1` | 15 of 21 | 0 | 0.995 | 0.887 | 0.8 | 0 | 7/7 |
| `2609.00536v1` | 0 of 33 | — | 0.996 | 0.971 | 0.982 | 0 | 21/21 |
| `2609.00558v1` | 6 of 7 | 0.0041 | 0.978 | 0.98 | 0.987 | 0 | none numbered |
| `2609.00559v1` | 6 of 6 | 0.0019 | 0.998 | 0.998 | 0.989 | 0 | 36/36 |
| `2609.00619v1` | 10 of 11 | 0 | 0.998 | 0.956 | 0.96 | 0 | 14/14 |
| `2609.00622v1` | 5 of 17 | 0.0008 | 0.991 | 0.987 | 0.995 | 0 | 65/65 |
| `2609.00690v1` | 0 of 35 | — | 0.997 | 0.997 | 0.997 | 0 | 86/86 |
| `2609.00693v1` | 8 of 12 | 0.0121 | 0.97 | 0.721 | 0.551 | 0 | none numbered |

- **Paragraphs:** 1,560 of 1,564 searchable paragraphs are aligned or approximate.
- **Captions:** 123 of 130 are aligned or approximate, once LaTeXML's "Figure 1:" tag is removed (PDFs often print "Fig. 1.").
- **References are the weak part: 281 of 531 aligned.**
  - In five papers, at most one reference per paper aligned. LaTeXML's rendering differs from the PDF in name order and punctuation, which suggests it rebuilt the bibliography from the `.bib` file.
  - Six papers aligned 100%, and one aligned 88%. This is why all-text coverage drops to 0.72–0.91 for `2609.00693v1`, `2609.00515v1` and `2609.00505v1`.
- **Short headings:** 101 of 395 headings are under 12 characters once LaTeXML's numbering tag is removed. They are not located by text; examples are "Methods" and "A".
- **Two bugs found during the spike:**
  - The PDF writes "Hölder" as "H¨ older". This is fixed by NFKD plus removing combining marks.
  - The HTML parser drops U+0000, which the first version used to mark removed math. Segments on both sides of the math merged and could never match. The fix is a visible marker. Before the fix, coverage on math-heavy papers read 0.53–0.72.

**Not measured:** whether a located span is at the correct PDF position, beyond being in order. No gold spans exist until T0041.

### 4. Equation-number localization

**Measured: 276 of 276 HTML equation labels located**, in 8 papers with numbered equations. Four papers have none.

- **Method:** each `ltx_tag_equation` label, such as "(3)" or "(S6b)", is matched in HTML order to a forward pdf.js item whose trimmed text equals the label.
- **Placement:** 270 of the 276 matched items lie in the right quarter of their column. All six exceptions are in the two-column ACL paper (`2609.00515v1`) and were not investigated.
- **Item shape:** pdf.js emits each label as its own item at the end of the equation's line. The plan's §5.6 rule should be "an item matching `^\(…\)$` at the right of its column", not "a line".

The PDF has more label-shaped items than the HTML has labels, 369 against 276. The extras are inline references such as "Eq. (3)". A PDF-only builder must therefore also check right alignment. This counts only label localization, not the equation region box.

### 5. Element and chunk counts, sizes and parse time

| Paper | pdf.js items | Max items on a page | Lines | Blocks | HTML text elements | Packed chunks | Est. tokens | Page text KB | Line boxes JSON KB | Line boxes binary KB | Parse ms | Align ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `1706.03762v7` | 2,696 | 322 | 839 | 401 | 147 | 45 | 10,405 | 42 | 27 | 20 | 180 | 49 |
| `2609.00504v1` | 33,650 | 1,295 | 4,152 | 2,627 | 589 | 157 | 45,188 | 181 | 137 | 100 | 185 | 251 |
| `2609.00505v1` | 4,803 | 354 | 1,323 | 369 | 269 | 93 | 22,800 | 91 | 46 | 32 | 144 | 83 |
| `2609.00512v1` | 4,366 | 771 | 1,169 | 486 | 107 | 49 | 13,362 | 53 | 39 | 28 | 109 | 35 |
| `2609.00515v1` | 4,465 | 477 | 1,504 | 237 | 204 | 76 | 18,243 | 73 | 52 | 36 | 54 | 66 |
| `2609.00536v1` | 15,672 | 891 | 1,955 | 1,354 | 392 | 72 | 21,104 | 84 | 66 | 47 | 127 | 101 |
| `2609.00558v1` | 2,376 | 720 | 671 | 290 | 80 | 29 | 7,090 | 28 | 22 | 16 | 327 | 17 |
| `2609.00559v1` | 4,828 | 1,388 | 962 | 464 | 94 | 31 | 8,595 | 34 | 32 | 23 | 47 | 28 |
| `2609.00619v1` | 2,821 | 534 | 1,024 | 270 | 132 | 58 | 13,336 | 53 | 32 | 25 | 65 | 43 |
| `2609.00622v1` | 8,730 | 852 | 1,499 | 784 | 198 | 65 | 18,185 | 73 | 50 | 36 | 75 | 62 |
| `2609.00690v1` | 20,774 | 1,004 | 2,233 | 1,715 | 409 | 44 | 20,478 | 82 | 75 | 54 | 94 | 113 |
| `2609.00693v1` | 2,892 | 717 | 979 | 274 | 163 | 67 | 13,860 | 55 | 34 | 23 | 76 | 63 |

| Plan §14.1 assumption | Assumed | Measured mean (median) |
|---|---|---|
| P, pages per paper | 20 | 21.2 (16) |
| T, text tokens per paper (bytes / 4) | 15,000 | 17,720 (16,022); 834 per page |
| C, child chunks per paper | ≈60 | 65.5 (62), ≤250-token element packing over HTML |
| S_pdf | 2 MB | 3.89 MB (2.74 MB); maximum 15.5 MB |
| S_html | 1 MB | 0.49 MB (0.32 MB); maximum 1.53 MB |
| Page text stored | — | 71 KB |
| Line boxes `[start, end, x0, y0, x1, y1]` | — | 51 KB as JSON, 37 KB as six 4-byte numbers |
| Whole-document pdf.js text extraction | ~seconds | 127 ms (104 ms), at most 336 ms |
| Prototype alignment | — | 75 ms (63 ms) |

**Database size estimate.** This is an estimate from the measured inputs, not a measurement. It comes to about 0.7–0.9 MB per paper version, slightly above the plan's 0.5–0.8 MB:
- page text: 71 KB;
- line boxes: 37 KB;
- element text: about 71 KB;
- 66 chunks of text and tsvector: about 130 KB;
- 66 × 3 KB `vector(768)`: about 200 KB;
- HNSW index: about 200–400 KB.

`halfvec` would halve the vector and index share.

### 6. Cross-origin `arxiv.org/pdf` and `Range` on Supabase signed URLs

**arXiv: works, as a full download.**
- **Headers:** the response carries `Access-Control-Allow-Origin: *` and `Accept-Ranges: bytes`. A ranged GET returns `206` with a correct `Content-Range`.
- **Browser:** the harness loaded `2609.00559v1` and `2609.00622v1` straight from arxiv.org, in 171 ms and 236 ms. Text matched the local copies on 23 of 23 pages.
- **Why the full download:** each PDF arrived as a single `200` response. arXiv sends no `Access-Control-Expose-Headers`, so pdf.js cannot read `Accept-Ranges` and disables range loading. A CORS preflight for a `Range` header returns `200` without CORS headers.
- **Cost:** each open costs the whole PDF, 3.9 MB on average and 15.5 MB at most in this sample.

**Supabase signed URL: honors `Range`.**
- **Method:** one CC BY paper (`2609.00622v1`, 1.22 MB) was uploaded to `paper-originals/t0039-spike/<uuid>.pdf` with the server key, given a 60-second signed URL, tested, then deleted. A database query confirmed the bucket was empty again.
- **Results:**
  - `bytes=0-1023` returned `206` with `Content-Range: bytes 0-1023/1220188` and a body starting `%PDF-`.
  - A suffix range returned the exact last 512 bytes.
  - The response carries `Access-Control-Allow-Origin: *`, and the preflight allows the `range` header.
- **Caveat:** the response has no `Accept-Ranges` header and no `Access-Control-Expose-Headers`. pdf.js will probably also stream these files whole, unless the viewer passes the length and a custom range transport. T0052 should measure this in the viewer.

### 7. pgvector version in the Supabase project

**Measured:**
- `vector` 0.8.2 is available but not installed, on PostgreSQL 17.11.
- `pg_trgm` 1.6 is available but not installed.
- `pg_cron` 1.6.4 is installed.
- `pgmq` 1.5.1 is available.

pgvector 0.8 supports HNSW, `halfvec` and iterative index scans. T0042 or T0048 needs `create extension vector` in its migration.

### 8. Gemini embedding batch size and free-tier limits

**Measured with the project's API key, on public arXiv text only:**
- **Model:** `models/gemini-embedding-2` is listed, with an input limit of 8,192 tokens. The preview and `gemini-embedding-001` (2,048 tokens) are also listed. The model list names `embedContent` and `asyncBatchEmbedContent`, but `batchEmbedContents` works.
- **Dimensions:** `outputDimensionality: 768` returns 768 values. The one vector checked had norm 1.000, so 768-dimension output appears to come normalized.
- **Batch size:** at most 100 requests per call. 101 is rejected with `400 INVALID_ARGUMENT`.
- **Per-minute quota:** 100 requests per minute per project per model, and each item in a batch counts as one request. The quota ID is `EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier`. A 50-item batch passed, and a 60-item batch a second later returned `429`, with a 35-second retry.
- **Usage:** 54 embeddings succeeded; the 101-item, 100-item and 60-item batches failed.

**Unknown: requests per day.** The API does not report it, so the owner needs to read it in AI Studio. At 100 per minute, a median paper (62 chunks) takes about one minute of quota, and the largest (157 chunks) about two.

## Contract changes for T0040

1. **`normForMatch` matches on letters and digits only.** The §7.3 page-text rule puts a space between every pdf.js item, so numbers and words split ("0 . 10", "particle like"). Matching needs a character-to-offset map back into page text. This is what `compactWithMap` in the spike's `page-text.mjs` does.
2. **Diacritics fold with NFKD and combining-mark removal**, not NFKC alone. This also maps math alphanumerics such as 𝑡 to `t`.
3. **The §7.3 correspondence holds by item index over items with `str`, including empty strings.** Record this invariant in JSDoc.
4. **Equation labels are items, not lines** (question 4). Add a right-of-column check.
5. **Reference elements from LaTeXML default to `approximate` or `unlocated` when the bibliography was regenerated.** The PDF-only reference parser should own reference location. HTML `bibitem` ids are used only for links.
6. **Headings under about 12 normalized characters need number plus title matching between aligned neighbours**, or they stay `unlocated`.
7. **Plan §5.6 PDF-only builder:** column detection needs the gutter rule from question 1.

## Reproduce

The papers, outputs and helper scripts live in a local scratch folder that is not committed. To rerun, download any set of arXiv PDF and HTML pairs into one folder:

```bash
node scripts/spikes/research/measure-pdf.mjs --dir <papers> --out results.json --expected expected.json --spot spot.txt
```

```bash
node scripts/spikes/research/serve-harness.mjs --papers <papers> --expected expected.json --port 3039
```

Open `http://127.0.0.1:3039/?source=local`, or `?source=arxiv&ids=2609.00559v1`. The result is in `window.__harnessResult`.
