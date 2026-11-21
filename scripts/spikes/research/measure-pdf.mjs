#!/usr/bin/env node
/**
 * T0039 throwaway measurements (plan §5.5, §5.6, §7.3). Not imported by app code.
 *
 * Usage:
 *   node scripts/spikes/research/measure-pdf.mjs --dir <folder with ID.pdf and optional ID.html> \
 *     [--out results.json] [--expected expected.json] [--spot spot.txt]
 *   node scripts/spikes/research/measure-pdf.mjs --pdf paper.pdf [--html paper.html] [--pdf ...]
 *
 * --out      full per-paper results (JSON)
 * --expected per-page text hashes for the browser harness (JSON)
 * --spot     column-run snippets for the manual reading-order spot check (text)
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { load } from "cheerio";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { buildPageText, compact, compactWithMap } from "./page-text.mjs";

const MAX_CASES = 12;
const CHUNK_TOKENS = 250;
const MIN_SEGMENT = 12;
/** Marks removed inline math. Not NUL: the HTML parser drops U+0000, which merged segments. */
const MATH_MARK = "\u27e6M\u27e7";
const CURSOR_WINDOW = 60_000;
const SHORT_WINDOW = 3_000;
const EQUATION_LABEL = /^\([A-Z]?\d+(?:\.\d+)*[a-z]?\)$/;

async function parseArguments(argv) {
  const cases = [];
  const options = { out: null, expected: null, spot: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    index += 1;
    if (flag === "--pdf") cases.push({ pdf: value, html: null });
    else if (flag === "--html" && cases.length) cases.at(-1).html = value;
    else if (flag === "--dir") {
      const names = (await readdir(value)).sort();
      for (const name of names.filter((file) => file.endsWith(".pdf"))) {
        const id = name.slice(0, -4);
        cases.push({ pdf: join(value, name), html: names.includes(`${id}.html`) ? join(value, `${id}.html`) : null });
      }
    } else if (flag === "--out" || flag === "--expected" || flag === "--spot") options[flag.slice(2)] = value;
    else throw new Error(`Invalid argument: ${flag}`);
  }
  if (!cases.length || cases.length > MAX_CASES) throw new Error(`Supply 1–${MAX_CASES} papers.`);
  return { cases, options };
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const round = (value, digits = 3) => Number(value.toFixed(digits));
const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Items grouped into lines by hasEOL, with line boxes [start, end, x0, y0, x1, y1] in PDF user space. */
function linesFor(items, itemStarts, itemIndexes, text) {
  const lines = [];
  let current = null;
  itemIndexes.forEach((itemIndex, position) => {
    const item = items[itemIndex];
    const [, , , , x, y] = item.transform;
    const start = itemStarts[position];
    const end = start + item.str.length;
    if (!current) current = { start, end, x0: x, y0: y, x1: x + item.width, y1: y + item.height, items: [] };
    current.end = end;
    if (item.str.trim()) {
      current.x0 = Math.min(current.x0, x);
      current.y0 = Math.min(current.y0, y);
      current.x1 = Math.max(current.x1, x + item.width);
      current.y1 = Math.max(current.y1, y + item.height);
    }
    current.items.push(itemIndex);
    if (item.hasEOL) { lines.push(current); current = null; }
  });
  if (current) lines.push(current);
  return lines.map((line) => ({ ...line, text: text.slice(line.start, line.end) }));
}

/** Blocks: consecutive lines with a similar left edge and normal line spacing (plan §5.6 PDF-only builder). */
function countBlocks(lines) {
  const heights = lines.map((line) => line.y1 - line.y0).filter((height) => height > 0);
  const lineHeight = median(heights) || 10;
  let blocks = 0;
  let previous = null;
  for (const line of lines) {
    if (!line.text.trim()) continue;
    const sameBlock = previous && Math.abs(line.x0 - previous.x0) < 15 && previous.y0 - line.y0 > 0 && previous.y0 - line.y0 < lineHeight * 1.8;
    if (!sameBlock) blocks += 1;
    previous = line;
  }
  return blocks;
}

/** Count inversions with merge sort (Kendall tau distance). */
function inversions(values) {
  if (values.length < 2) return 0;
  const middle = Math.floor(values.length / 2);
  const left = values.slice(0, middle);
  const right = values.slice(middle);
  let count = inversions(left) + inversions(right);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < left.length && j < right.length) {
    if (left[i] <= right[j]) values[k++] = left[i++];
    else { values[k++] = right[j++]; count += left.length - i; }
  }
  while (i < left.length) values[k++] = left[i++];
  while (j < right.length) values[k++] = right[j++];
  return count;
}

/**
 * Two-column detection and content-order agreement, at line level. A body line is a narrow line
 * (under 47% of the page width) wholly in one half. Geometric order: left column top-to-bottom,
 * then right column. Content order that reads column by column has zero inversions. A page counts
 * as two-column only if lines crossing the middle (title, abstract, wide figures) hold at most 20%
 * of its characters; otherwise single-column math lines that pdf.js splits look like two columns.
 */
function readingOrder(lines, viewport) {
  const middle = viewport.width / 2;
  const body = [];
  let totalChars = 0;
  let crossingChars = 0;
  for (const line of lines) {
    const chars = line.text.trim().length;
    if (chars < 10) continue;
    totalChars += chars;
    if (line.x0 < middle - 8 && line.x1 > middle + 8) crossingChars += chars;
    const narrow = line.x1 - line.x0 < viewport.width * 0.47;
    if (narrow && line.x1 <= middle + 8) body.push({ column: 0, y: line.y0, x: line.x0, chars });
    else if (narrow && line.x0 >= middle - 8) body.push({ column: 1, y: line.y0, x: line.x0, chars });
  }
  const leftChars = body.filter((line) => line.column === 0).reduce((sum, line) => sum + line.chars, 0);
  const rightChars = body.filter((line) => line.column === 1).reduce((sum, line) => sum + line.chars, 0);
  const bodyChars = leftChars + rightChars;
  const twoColumn = totalChars > 0 && bodyChars / totalChars >= 0.5 && crossingChars / totalChars <= 0.2
    && Math.min(leftChars, rightChars) / bodyChars >= 0.25;
  if (!twoColumn) return { twoColumn: false };
  const keyed = body.map((entry, contentIndex) => ({ ...entry, contentIndex, yBucket: Math.round(entry.y / 3) }));
  const geometric = [...keyed].sort((a, b) => a.column - b.column || b.yBucket - a.yBucket || a.x - b.x);
  const rank = new Map(geometric.map((entry, position) => [entry.contentIndex, position]));
  const sequence = keyed.map((entry) => rank.get(entry.contentIndex));
  const pairs = (sequence.length * (sequence.length - 1)) / 2;
  const inverted = inversions([...sequence]);
  let switches = 0;
  for (let index = 1; index < keyed.length; index += 1) if (keyed[index].column !== keyed[index - 1].column) switches += 1;
  return { twoColumn: true, bodyLines: keyed.length, bodyShare: round(bodyChars / totalChars), columnSwitches: switches, inversionRate: pairs ? inverted / pairs : 0 };
}

/** Column runs on a page: content-order stretches in one column, with snippets for the manual check. */
function columnRuns(items, itemStarts, itemIndexes, text, viewport) {
  const middle = viewport.width / 2;
  const runs = [];
  itemIndexes.forEach((itemIndex, position) => {
    const item = items[itemIndex];
    if (!item.str.trim() || item.width <= 0) return;
    const x0 = item.transform[4];
    const column = x0 + item.width <= middle + 4 ? "L" : x0 >= middle - 4 ? "R" : "S";
    const start = itemStarts[position];
    const end = start + item.str.length;
    if (runs.length && runs.at(-1).column === column) runs.at(-1).end = end;
    else runs.push({ column, start, end });
  });
  return runs.filter((run) => run.end - run.start >= 40).map((run) => {
    const body = text.slice(run.start, run.end).replace(/\s+/g, " ");
    return `${run.column} ${run.end - run.start}ch | ${body.slice(0, 70)} … ${body.slice(-70)}`;
  });
}

/** HTML text elements in document order (LaTeXML), split into math-free segments. */
function htmlElements($) {
  $("script, style, nav, .ltx_page_header, .ltx_page_footer, .ltx_TOC, .ltx_role_footnote, .ltx_note_outer, .ltx_bib_cited, .ltx_bib_external, .ltx_bib_links").remove();
  const root = $("article").length ? $("article").first() : $("body");
  const selector = "p.ltx_p, .ltx_title, figcaption.ltx_caption, li.ltx_bibitem";
  const elements = [];
  root.find(selector).each((_, node) => {
    const element = $(node);
    if (element.is("p.ltx_p") && element.parents("figcaption, li.ltx_bibitem, table, .ltx_tabular").length) return;
    if (element.is(".ltx_title") && element.parents("figcaption").length) return;
    const kind = element.is("figcaption") ? "caption" : element.is("li") ? "reference" : element.is(".ltx_title") ? "heading" : "paragraph";
    const clone = element.clone();
    clone.find("math").replaceWith(` ${MATH_MARK} `);
    clone.find(".ltx_tag").remove();
    const raw = clone.text();
    const segments = raw.split(MATH_MARK).map((part) => compact(part)).filter(Boolean);
    const chars = segments.reduce((sum, segment) => sum + segment.length, 0);
    if (chars) elements.push({ kind, segments, chars, words: raw.replaceAll(MATH_MARK, " ").split(/\s+/).filter(Boolean).length, text: raw });
  });
  return elements;
}

function uniqueIndex(haystack, needle) {
  const first = haystack.indexOf(needle);
  return first >= 0 && haystack.indexOf(needle, first + 1) < 0 ? first : -1;
}

/** Longest increasing subsequence over anchor positions (patience sorting). */
function longestIncreasing(anchors) {
  const tails = [];
  const previous = new Array(anchors.length).fill(-1);
  anchors.forEach((anchor, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (anchors[tails[mid]].pdf < anchor.pdf) low = mid + 1; else high = mid;
    }
    if (low > 0) previous[index] = tails[low - 1];
    tails[low] = index;
  });
  const chain = [];
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) chain.unshift(anchors[index]);
  return chain;
}

/**
 * Prototype aligner (plan §5.6): exact segment search from a monotone cursor, then rare 8-gram
 * anchors (unique in the PDF stream) chained by longest increasing subsequence.
 */
function alignElement(element, pdfCompact, cursor) {
  const floating = element.kind === "caption" || element.kind === "reference";
  let local = floating ? 0 : cursor;
  let matched = 0;
  let matchable = 0;
  let outOfOrder = false;
  let first = -1;
  let last = -1;
  for (const segment of element.segments) {
    if (segment.length < MIN_SEGMENT) continue;
    matchable += segment.length;
    let position = pdfCompact.indexOf(segment, local);
    const window = segment.length < 24 ? SHORT_WINDOW : CURSOR_WINDOW;
    if (position >= 0 && !floating && position - local > window) position = -1;
    if (position >= 0 && floating && segment.length < 24) position = -1;
    if (position < 0 && segment.length >= 24) {
      const anywhere = uniqueIndex(pdfCompact, segment);
      if (anywhere >= 0) { position = anywhere; outOfOrder = anywhere < local; }
    }
    if (position >= 0) {
      matched += segment.length;
      if (first < 0) first = position;
      last = position + segment.length;
      local = Math.max(local, last);
      continue;
    }
    const grams = [];
    const words = segment.length >= 40 ? segment.match(/.{1,5}/g) : [];
    for (let start = 0; start + 8 <= words.length; start += 1) {
      const gram = words.slice(start, start + 8).join("");
      const at = uniqueIndex(pdfCompact, gram);
      if (at >= 0) grams.push({ segmentStart: start * 5, length: gram.length, pdf: at });
    }
    const chain = longestIncreasing(grams.filter((gram) => floating || gram.pdf >= local - 2_000));
    let covered = 0;
    let coveredTo = -1;
    for (const gram of chain) {
      const from = Math.max(gram.segmentStart, coveredTo);
      const to = gram.segmentStart + gram.length;
      if (to > from) covered += to - from;
      coveredTo = Math.max(coveredTo, to);
      if (first < 0) first = gram.pdf;
      last = Math.max(last, gram.pdf + gram.length);
    }
    matched += Math.min(covered, segment.length);
    if (chain.length) local = Math.max(local, chain.at(-1).pdf + chain.at(-1).length);
  }
  const score = matchable ? matched / matchable : null;
  const status = score === null ? "short" : score >= 0.9 ? "aligned" : score >= 0.6 ? "approximate" : "unlocated";
  const nextCursor = !floating && score !== null && score >= 0.6 ? Math.max(cursor, local) : cursor;
  return { status, score, matched, matchable, outOfOrder, first, last, nextCursor };
}

function alignHtml(elements, pdfCompact) {
  let cursor = 0;
  const byStatus = { aligned: 0, approximate: 0, unlocated: 0, short: 0 };
  const byKind = {};
  let matched = 0;
  let matchable = 0;
  let bodyMatched = 0;
  let bodyMatchable = 0;
  let outOfOrder = 0;
  const unlocatedSamples = [];
  for (const element of elements) {
    const result = alignElement(element, pdfCompact, cursor);
    cursor = result.nextCursor;
    byStatus[result.status] += 1;
    byKind[element.kind] ??= { total: 0, aligned: 0, approximate: 0, unlocated: 0, short: 0 };
    byKind[element.kind].total += 1;
    byKind[element.kind][result.status] += 1;
    matched += result.matched;
    matchable += result.matchable;
    if (element.kind !== "reference") { bodyMatched += result.matched; bodyMatchable += result.matchable; }
    if (result.outOfOrder) outOfOrder += 1;
    if (result.status === "unlocated" && unlocatedSamples.length < 3) unlocatedSamples.push(`${element.kind}: ${element.text.replaceAll(MATH_MARK, "[math]").replace(/\s+/g, " ").trim().slice(0, 100)}`);
  }
  const located = elements.length - byStatus.short;
  return {
    elements: elements.length,
    textCoverage: matchable ? round(matched / matchable) : null,
    bodyTextCoverage: bodyMatchable ? round(bodyMatched / bodyMatchable) : null,
    alignedOrApproximateShare: located ? round((byStatus.aligned + byStatus.approximate) / located) : null,
    byStatus, byKind, outOfOrderElements: outOfOrder, unlocatedSamples,
  };
}

/**
 * Numbered equations: each HTML label "(N)" is located at a PDF item whose trimmed text is the
 * label, in the right part of its column, searching forward in reading order.
 */
function locateEquations($, labelItems) {
  const labels = [];
  $(".ltx_tag_equation").each((_, node) => { labels.push($(node).text().trim()); });
  let cursor = 0;
  let located = 0;
  let rightAligned = 0;
  const missing = [];
  for (const label of labels) {
    const found = labelItems.findIndex((item, index) => index >= cursor && item.label === label);
    if (found >= 0) {
      located += 1;
      if (labelItems[found].rightAligned) rightAligned += 1;
      cursor = found + 1;
    } else if (missing.length < 5) missing.push(label);
  }
  return {
    htmlNumberedEquations: labels.length, pdfLabelItems: labelItems.length, pdfRightAlignedLabelItems: labelItems.filter((item) => item.rightAligned).length,
    located, locatedRate: labels.length ? round(located / labels.length) : null, locatedRightAligned: rightAligned, missingSamples: missing,
  };
}

function htmlCounts($) {
  return {
    sections: $("section.ltx_section, section.ltx_subsection, section.ltx_subsubsection, section.ltx_appendix").length,
    paragraphs: $("div.ltx_para").length,
    displayEquations: $("table.ltx_equation, table.ltx_equationgroup").length,
    numberedEquations: $(".ltx_tag_equation").length,
    figures: $("figure.ltx_figure").length,
    tables: $("figure.ltx_table").length,
    references: $("li.ltx_bibitem").length,
    mathAlttext: $("math[alttext]").length,
    conversionErrors: $(".ltx_ERROR").length,
  };
}

/** Greedy element packing into ≤250-token child chunks (chars/4 tokens), restarting at headings. */
function countChunks(elements) {
  let chunks = 0;
  let open = 0;
  for (const element of elements) {
    if (element.kind === "reference") continue;
    const tokens = Math.ceil(element.text.replace(/\s+/g, " ").length / 4);
    if (element.kind === "heading") { if (open) chunks += 1; open = 0; continue; }
    if (tokens > CHUNK_TOKENS) { if (open) chunks += 1; chunks += Math.ceil(tokens / CHUNK_TOKENS); open = 0; continue; }
    if (open + tokens > CHUNK_TOKENS) { chunks += 1; open = 0; }
    open += tokens;
  }
  return chunks + (open ? 1 : 0);
}

async function measureCase(entry) {
  const data = new Uint8Array(await readFile(entry.pdf));
  const bytes = data.byteLength; // pdf.js transfers (detaches) the buffer to its worker
  const started = performance.now();
  const loadingTask = pdfjs.getDocument({ data, verbosity: 0, isEvalSupported: false });
  try {
    const document = await loadingTask.promise;
    const openMs = performance.now() - started;
    const pages = [];
    const pageTexts = [];
    const allLines = [];
    const spot = [];
    const twoColumnPages = [];
    const labelItems = [];
    let lineBoxCount = 0;
    let itemCount = 0;
    let blocks = 0;
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const { text, itemStarts, itemIndexes } = buildPageText(content.items);
      const lines = linesFor(content.items, itemStarts, itemIndexes, text);
      allLines.push(...lines);
      const order = readingOrder(lines, viewport);
      for (const item of content.items) {
        const label = typeof item.str === "string" ? item.str.trim() : "";
        if (!EQUATION_LABEL.test(label)) continue;
        const x = item.transform[4];
        const columnLeft = order.twoColumn && x >= viewport.width / 2 ? viewport.width / 2 : 0;
        const columnRight = order.twoColumn && x < viewport.width / 2 ? viewport.width / 2 : viewport.width;
        labelItems.push({ label, page: number, rightAligned: x > columnLeft + (columnRight - columnLeft) * 0.75 });
      }
      if (order.twoColumn) {
        twoColumnPages.push({ page: number, ...order, inversionRate: round(order.inversionRate, 4) });
        const runs = columnRuns(content.items, itemStarts, itemIndexes, text, viewport);
        spot.push(`  page ${number} runs: ${runs.map((run) => run.slice(0, 1)).join("")}`);
        if (twoColumnPages.length <= 3) spot.push(...runs.map((run) => `    ${run}`));
      }
      lineBoxCount += lines.length;
      itemCount += itemIndexes.length;
      blocks += countBlocks(lines);
      pages.push({ page: number, width: Math.round(viewport.width), height: Math.round(viewport.height), rotation: page.rotate, items: itemIndexes.length, lines: lines.length, chars: text.length, sha256: sha256(text) });
      pageTexts.push(text);
      page.cleanup();
    }
    const parseMs = performance.now() - started;
    const pageTextBytes = pageTexts.reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0);
    const lineBoxJson = JSON.stringify(allLines.map((line) => [line.start, line.end, ...[line.x0, line.y0, line.x1, line.y1].map((value) => Math.round(value * 10) / 10)]));
    const result = {
      id: basename(entry.pdf, ".pdf"), bytes, pages: document.numPages,
      openMs: Math.round(openMs), parseMs: Math.round(parseMs),
      pdf: {
        items: itemCount, lines: lineBoxCount, blocks, pageTextChars: pageTexts.reduce((sum, text) => sum + text.length, 0), pageTextBytes,
        estimatedTokens: Math.round(pageTextBytes / 4), lineBoxJsonBytes: Buffer.byteLength(lineBoxJson), lineBoxBinaryBytes: lineBoxCount * 6 * 4,
        equationLabelItems: labelItems.length,
        maxItemsPerPage: Math.max(...pages.map((page) => page.items)),
        rotations: [...new Set(pages.map((page) => page.rotation))], pageSizes: [...new Set(pages.map((page) => `${page.width}x${page.height}`))],
      },
      readingOrder: {
        twoColumnPages: twoColumnPages.length,
        medianInversionRate: round(median(twoColumnPages.map((page) => page.inversionRate)), 4),
        maxInversionRate: round(Math.max(0, ...twoColumnPages.map((page) => page.inversionRate)), 4),
        pagesWithInterleaving: twoColumnPages.filter((page) => page.columnSwitches > 4).map((page) => ({ page: page.page, switches: page.columnSwitches, inversionRate: page.inversionRate })),
      },
      html: null, alignment: null, equations: null,
      pageHashes: pages.map((page) => ({ page: page.page, sha256: page.sha256, chars: page.chars, items: page.items })),
      spot,
    };
    if (entry.html) {
      const alignStarted = performance.now();
      const $ = load(await readFile(entry.html, "utf8"));
      result.html = { bytes: (await readFile(entry.html)).byteLength, ...htmlCounts($) };
      result.equations = locateEquations($, labelItems);
      const elements = htmlElements($);
      const pdfCompact = compactWithMap(pageTexts.join("\n")).compact;
      result.alignment = { ...alignHtml(elements, pdfCompact), alignMs: Math.round(performance.now() - alignStarted) };
      result.chunks = { elementPacked: countChunks(elements), naive: Math.ceil(result.pdf.estimatedTokens / CHUNK_TOKENS) };
    } else {
      result.chunks = { elementPacked: null, naive: Math.ceil(result.pdf.estimatedTokens / CHUNK_TOKENS) };
    }
    return result;
  } finally {
    await loadingTask.destroy();
  }
}

try {
  const { cases, options } = await parseArguments(process.argv.slice(2));
  const results = [];
  for (const entry of cases) {
    try { results.push(await measureCase(entry)); }
    catch (error) { results.push({ id: basename(entry.pdf, ".pdf"), error: error instanceof Error ? error.message : String(error) }); }
  }
  const generatedAt = new Date().toISOString();
  const pdfjsVersion = pdfjs.version;
  if (options.out) await writeFile(options.out, `${JSON.stringify({ generatedAt, pdfjsVersion, results: results.map((result) => ({ ...result, spot: undefined })) }, null, 2)}\n`);
  if (options.expected) await writeFile(options.expected, `${JSON.stringify({ generatedAt, pdfjsVersion, papers: results.filter((result) => !result.error).map((result) => ({ id: result.id, pages: result.pageHashes })) })}\n`);
  if (options.spot) await writeFile(options.spot, results.map((result) => [`${result.id}`, ...(result.spot ?? [])].join("\n")).join("\n\n"));
  const summary = results.map((result) => result.error ? { id: result.id, error: result.error } : {
    id: result.id, pages: result.pages, parseMs: result.parseMs, twoColPages: result.readingOrder.twoColumnPages,
    medInv: result.readingOrder.medianInversionRate, interleaved: result.readingOrder.pagesWithInterleaving.length,
    coverage: result.alignment?.textCoverage ?? null, body: result.alignment?.bodyTextCoverage ?? null, located: result.alignment?.alignedOrApproximateShare ?? null,
    outOfOrder: result.alignment?.outOfOrderElements ?? null, eqRate: result.equations?.locatedRate ?? null,
    eqN: result.equations?.htmlNumberedEquations ?? null, chunks: result.chunks.elementPacked, tokens: result.pdf.estimatedTokens,
  });
  console.table(summary);
  if (results.some((result) => result.error)) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
