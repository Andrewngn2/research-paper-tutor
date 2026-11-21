/**
 * T0054 corpus build (plan §12.5 `build-fixtures.mts`): runs the shipped doc-v1 builder on the six CC BY benchmark
 * PDFs and caches each build as JSON in `.eval-cache/builds/` (gitignored), then chunks it with the shipped chunker
 * and compares its structure with the committed T0047 element fixture.
 *
 *   node scripts/eval/build-fixtures.mts --download            # fetch missing PDFs from arXiv (≥ 3 s apart), then build
 *   node scripts/eval/build-fixtures.mts --pdf-dir ~/papers    # use local <key>.pdf files (SHA-256 checked)
 *   node scripts/eval/build-fixtures.mts --papers 2609.00558v1 # a subset
 *
 * PDFs are cached in `.eval-cache/pdfs/` and verified against the benchmark README's SHA-256. No Gemini call and no
 * database access. Without any PDF, the retrieval harness falls back to the committed element fixtures.
 */
import { chunkBuild, buildFromElementFixture, buildFromPdf, loadCorpus, localArxivGate, obtainPdf, saveBuild, structureDifferences } from "./lib/corpus.ts";
import { UsageError, parseArgs, runMain } from "./lib/common.ts";

await runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { download: "flag", "pdf-dir": "value", papers: "value", help: "flag" });
  if (args.flags.has("help")) {
    console.log("usage: build-fixtures.mts [--download] [--pdf-dir <dir>] [--papers <key,key>]");
    return 0;
  }
  const corpus = loadCorpus();
  const wanted = args.values.get("papers")?.split(",").map((key) => key.trim()) ?? corpus.map((paper) => paper.key);
  const unknown = wanted.filter((key) => !corpus.some((paper) => paper.key === key));
  if (unknown.length > 0) throw new UsageError(`Unknown papers: ${unknown.join(", ")}.`);
  const gate = localArxivGate();
  let failures = 0;
  for (const paper of corpus.filter((candidate) => wanted.includes(candidate.key))) {
    try {
      const { bytes, origin } = await obtainPdf(paper, { pdfDir: args.values.get("pdf-dir"), download: args.flags.has("download"), gate });
      const started = performance.now();
      const build = await buildFromPdf(paper, bytes);
      const path = saveBuild(build);
      const set = chunkBuild(paper, build);
      const differences = structureDifferences(build, buildFromElementFixture(paper));
      console.log(JSON.stringify({
        paper: paper.key, split: paper.split, pdf: origin, bytes: bytes.byteLength, pages: build.pages.length, elements: build.elements.length,
        warnings: build.quality.warnings.length, children: set.children.length, retrievableChildren: set.stats["retrievableChildren"] ?? null,
        parents: set.parents.length, structureDifferencesVsCommittedFixture: differences, buildMs: Math.round(performance.now() - started), cached: path,
      }));
      if (differences > 0) console.warn(`${paper.key}: the build differs from fixtures/research/doc-v1-elements/ in ${differences} elements (builder or pdf.js changed?).`);
    } catch (error) {
      failures += 1;
      console.error(`${paper.key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return failures === 0 ? 0 : 1;
});
