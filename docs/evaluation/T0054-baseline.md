# T0054 — Phase 1 evaluation baseline and gate report

## Status

**Update 2026-11-19: the full live run is done and the Phase 1 gate reads GO** (test gold-in-pack 0.887, citation support 0.907; see Results). The benchmark items and the answer audit were both reviewed by Claude at the owner's request, not by the owner. The text below this paragraph describes the state on 2026-11-18.

**Harness ready; no quality number has been measured yet.** Every measured value in this report is marked
"not measured yet". The harness was built and validated offline on 2026-11-18. No Gemini call was made, no `.env*`
file was read, no hosted Supabase project was contacted, and nothing was deployed. The only network traffic was six
gated PDF downloads from arXiv, 3 s or more apart, of the CC BY benchmark papers. They are kept in the gitignored
`.eval-cache/`.

The Phase 1 exit gate (plan §15) cannot be decided yet, for three reasons:

1. All 196 benchmark items are unverified model drafts (`"verified": false`, T0041).
2. Real Gemini embeddings and generation have not been run.
3. No owner audit exists.

`node scripts/eval/gate.mts` currently prints **INCOMPLETE**.

## What the harness measures

| Step | What runs | Code |
|---|---|---|
| Corpus | The six CC BY benchmark papers (README table: 4 dev, 2 test). The PDF comes from a local path, the cache, or one gated arXiv download, and is checked against the README SHA-256. | `scripts/eval/build-fixtures.mts`, `lib/corpus.ts` |
| Build | The shipped `extractPdfLayer()` and `buildPdfStructure()` (doc-v1), stored the same way as the `build_pdf` step. The build is cached as JSON. The committed element fixtures are the offline fallback (`--build-source fixture`). | `lib/corpus.ts` |
| Chunks | The shipped `chunkDocument()`, using the paper title as the `chunk` step does. | `lib/corpus.ts` |
| Index | A throwaway local PostgreSQL 18 with all 17 migrations (`local-db.mts`). Papers go in through the shipped stores: `storeDocumentBuild`, `storeChunkSet`, `ensureIndexVersion`, `listMissingEmbeddings`, `storeEmbeddings`, `validateIndexVersion` and `publishIndexVersion`. | `lib/ingest.ts`, `lib/pg-rpc.ts` |
| Embeddings | The shipped `requestGeminiEmbeddings()`, with the §6.3 prefixes from `documentEmbeddingText()` and `queryEmbeddingText()`. The on-disk cache is keyed by (space, model, prefix template, sha256(text)). | `lib/embedders.ts`, `lib/cache.ts` |
| Retrieval | The shipped `hybridSearch()` and `assembleEvidencePack(evidenceAssemblyInput(...))`, with `RETRIEVAL_CONFIG` `retrieval-v1` (`sha256:1c5d2df0…411f5`) and real SQL functions. Only the RPC transport is a stand-in: `psql` instead of PostgREST. | `lib/evaluate.ts` |
| Generation | The ask pipeline without persistence: search, pack, the shipped `loadCitationDocuments()`, then the shipped `answerWithEvidence()`, which runs the prompt, schema, citation pipeline and at most one repair. Requests go through the shared `requestResearchAnswerText()`, the same request the app sends. | `lib/generate.ts` |
| Gate | Gold-in-pack ≥ 0.75 (E3, answerable) and citation support ≥ 0.85 (owner audit). | `lib/metrics.ts` `phaseOneGate`, `gate.mts` |

**Items.** Phase 1 evaluates the `ask` items: 97 on dev (89 answerable, 8 unanswerable) and 69 on test. Selection
modes are counted but not run (16 dev, 13 test). They need Phase 3 selection-aware retrieval (F072, F081).

**Experiments (§12.6).** The three experiments differ only in which retriever lists exist. Routing, RRF, element
deduplication, rank bonuses, evidence assembly and every parameter are the shipped values.

| ID | Retrievers | How |
|---|---|---|
| E1 | Dense only | The full-text and label RPCs return empty |
| E2 | Full-text only (English and simple) | The dense and label RPCs return empty |
| E3 | Hybrid RRF as shipped: dense, both full-text lists and label pinning | Nothing is disabled |

**Metrics (§12.3).** Gold is page-text spans. Each hit, and each evidence item, is mapped to page-text ranges through
its provenance. A gold span is *covered* when ≥ 50% of its non-whitespace characters fall inside the ranges.

| Metric | Definition in the harness |
|---|---|
| Recall@5 / @10 | Fraction of gold spans covered by the union of the top-k hits. |
| All gold @10 | All spans are covered by the top 10 hits. |
| MRR | 1 / the first rank at which any span is covered. |
| nDCG@10 | Each span earns gain 1 at the rank where it becomes covered. The ideal ranking covers one new span per rank. |
| **Gold-in-pack** | Every gold span is covered by the final `EvidencePack`. An item counts only the text it actually contains: the whole element, or the chunk pieces whose text it contains, so one sentence window of a long paragraph does not count for the whole paragraph. |
| Structural accuracy | Answerable items whose question names a label the router parses. Correct when every label is found and a pinned hit covers a gold span. Reported only when label lookup runs (E3). |
| Result-vs-description | Items with distractors. Pass when gold is covered at a better rank than the distractor. A shared merged hit counts as a tie. |
| τ data (F066) | The weak-retrieval rate and the best dense cosine (p10/p50/p90) for answerable and unanswerable items. |
| Generation (automatic) | Outcomes, abstention recall, false-abstention rate and precision, citation statuses (verified, element_only, unlocated, rejected), rejected-before-display rate, downgrades, repairs, `supportUnverified` blocks, and the share of shown citations whose location overlaps a gold span (a hint, not the metric). |
| Generation (owner) | Correctness 0/1/2 per answer, and support per shown citation: supported, partial or unsupported. **Citation support precision = supported / judged**, and partial counts as not supported. |

**Gate (§15, `phaseOneGate`).** The gate reports INCOMPLETE until all of these hold:

- the run used real Gemini embeddings and generation;
- every evaluated item is owner-verified;
- the audit is fully judged;
- the run is on the test split. With `--allow-interim`, a dev run is accepted and labelled INTERIM.

Then GO requires gold-in-pack ≥ 0.75 **and** citation support ≥ 0.85, both thresholds inclusive. Anything else is
NO-GO.

## Owner commands (live run)

Run these from the repository root. The test split runs only with `--i-have-verified`.

```sh
# 0. Verify the benchmark items first (fixtures/research/benchmark/README.md, "Owner verification"); npm test after editing.
node scripts/eval/local-db.mts up                                   # throwaway local PostgreSQL 18 (Homebrew), localhost:55454
node scripts/eval/build-fixtures.mts --download                     # six PDFs (cached after the first time) → doc-v1 builds
node scripts/eval/retrieval.mts --dry-run --full                    # cost estimate; no calls

# 1. Dev: retrieval E1–E3 (≈360 embedding items, about 7 min), then a 20-item generation sample (≤ 40 calls)
node --env-file=.env.local scripts/eval/retrieval.mts --live
node --env-file=.env.local scripts/eval/generation.mts run --live
#    fill .eval-cache/results/generation-dev-gemini/audit.csv, then:
node scripts/eval/generation.mts score
node scripts/eval/gate.mts --split dev --allow-interim               # INTERIM reading

# 2. Test (after verification; ≈237 embedding items, about 4 min; ≤ 40 calls)
node --env-file=.env.local scripts/eval/retrieval.mts --live --split test --i-have-verified
node --env-file=.env.local scripts/eval/generation.mts run --live --split test --i-have-verified
#    fill .eval-cache/results/generation-test-gemini/audit.csv, then:
node scripts/eval/generation.mts score --split test --i-have-verified
node scripts/eval/gate.mts                                          # the Phase 1 gate: GO / NO-GO / INCOMPLETE

node scripts/eval/local-db.mts down                                 # when finished
```

`--env-file` makes Node read the key. The harness itself reads only `GEMINI_API_KEY` and, optionally,
`GEMINI_MODEL` from the process environment.

**Defaults.** Embeddings run at 50 items/min (`--embed-per-minute`) with a budget of 500 items per run
(`--max-embed-items`). Generation runs at 10 calls/min (`--generate-per-minute`) with a budget of 2 × `--limit`
(`--max-generate-calls`).

**Stops.** A run stops cleanly with exit code 3 in three cases:

- the embedding budget is reached;
- a generation item does not have two calls left in the budget;
- a 429 repeats after one wait.

Everything already paid for stays in `.eval-cache/`, so the same command resumes the run.

**Results.** They go to `.eval-cache/results/` (`--out` to change it). Copy the numbers into the tables below and
commit the filled `audit.csv` next to this report, for example `docs/evaluation/T0054-audit-dev.csv`. `generation.mts
run` refuses to overwrite an audit sheet that already holds judgements.

## Dry-run cost estimate (full run)

`node scripts/eval/retrieval.mts --dry-run --full`, 2026-11-18, with an empty Gemini cache and the cached PDF builds:

| | Embedding items | Embedding calls | Minutes at 50 items/min | Share of an assumed 1,000/day |
|---|---|---|---|---|
| Dev: 263 chunks of 4 papers + 97 queries | 360 | 8 | 7 | 36% |
| Test: 168 chunks of 2 papers + 69 queries | 237 | 5 | 4 | 24% |
| **Total** | **597** | **12** | **11** | **60%** |

| Generation sample | Items | Expected calls (r = 0.1) | Worst case | Minutes at 10/min |
|---|---|---|---|---|
| Dev | 20 | 22 | 40 | 2 |
| Test | 20 | 22 | 40 | 2 |

The free tier counts each batch item as one request (T0048), and the daily limit is unknown (F060). To stay inside
an assumed 1,000/day, run dev and test on different days, or keep the default 500-item budget, which stops before
the test split if both run on the same day. Re-runs cost nothing. Generation calls go against the free tier's
generation RPD, assumed to be 500.

## Harness validation with fake embeddings (NOT a quality measurement)

These runs used `--fake-embeddings`: dense vectors are a deterministic hashed bag of words, which makes "dense" a
second lexical retriever. They used a fake generator that knows nothing about the question; it quotes the evidence
sentence sharing the most words with it. **The numbers show that the harness works. They say nothing about
retrieval or answer quality.** They ran on the dev split with the PDF builds of the 4 dev papers, on the local
database with the stub `vector`.

**Retrieval** (`retrieval.mts --fake-embeddings`, 28 s, 291 searches):

| Metric (89 answerable) | E1 dense | E2 full-text | E3 hybrid |
|---|---|---|---|
| Recall@5 | 0.494 | 0.603 | 0.665 |
| Recall@10 | 0.594 | 0.762 | 0.762 |
| MRR | 0.441 | 0.458 | 0.537 |
| nDCG@10 | 0.476 | 0.532 | 0.598 |
| Gold-in-pack | 0.596 | 0.787 | 0.764 |
| Structural accuracy (n = 14) | — | — | 0.857 |
| Result-vs-description (n = 12) | 0.250 | 0.250 | 0.250 |
| Weak-retrieval flag, unanswerable | 0.00 | 0.00 | 0.00 |

The E3 adoption rule computed "not adopted" (−2.2 pp versus E2), which is meaningless with fake vectors.

**Generation** (`generation.mts run --fake-embeddings`, 20 items):

- 24 calls, including 4 repairs;
- 50 citations generated: 40 shown, all `verified` with anchors (the PDF builds have line boxes), and 10 rejected
  (`quote_not_found`, by design);
- 10 claims downgraded;
- 26% of shown citations overlapped gold.

**Checks performed:**

| Check | Result |
|---|---|
| PDF downloads | All 6 match the README SHA-256. |
| PDF build vs committed fixture | The doc-v1 build of each PDF equals its committed T0047 element fixture: 0 differing elements in all 6 papers. Kind, span, section path, label and text were compared. |
| Fixture fallback | `--build-source fixture` gives the same E1–E3 summaries as the PDF builds. |
| Migrations | All 17 apply on the throwaway database. |
| Indexing | All 4 dev papers validate and publish through the shipped stores. |
| Cache consistency | Every stored chunk text matches its locally planned cache key (the harness errors otherwise). |
| Determinism, same index | Byte-identical results across repeated runs. |
| Determinism, after a re-index | E1 and E3 identical; 2 E2 items changed MRR/nDCG because fusion ties are broken by random chunk UUIDs (F080). Gold-in-pack identical. |
| Cache reuse | A second run made 0 embedding calls and reused the indexed corpus. |
| Pacing and budget | `--embed-per-minute 30 --max-embed-items 70` embedded 30 items, waited 60 s, embedded 30 more, stopped cleanly with exit 3, and kept 60 cached vectors. `--max-generate-calls 3` stopped before the third item with exit 3 and wrote nothing partial. |
| Guards | The test split without `--i-have-verified` refuses before opening the file. `--live` without a key refuses before any call. An unknown option is an error. A database without `eval_harness.marker` is refused. |
| Score and gate | A synthetic audit fill (supported if the quote overlaps gold; not an owner judgement, deleted afterwards) scored 10/40 = 0.25. `gate.mts --split dev --fake-embeddings --allow-interim` printed INCOMPLETE: fake embedder and generator, 97 + 20 unverified items. |

**Not shown by the validation:**

- semantic retrieval quality;
- answer quality and citation support;
- any test-split behaviour (test was never run);
- pgvector itself (F064);
- PostgREST;
- latency (F067; psql per RPC is not a measurement).

## Results (to fill in after the live run)

Embedding model `gemini-embedding-2@768`, generation model `gemini-3.1-flash-lite` unless `GEMINI_MODEL` says
otherwise. The values below were measured on 2026-11-19; any cell still saying "not measured yet" was not run.

### Retrieval, dev (89 answerable / 8 unanswerable `ask` items)

Measured 2026-11-19 (`retrieval.mts --live`, 360 embedding items in 8 calls, none cached). The items were reviewed by
Claude at the owner's request, not by the owner (`fixtures/research/benchmark/README.md`).

| Metric | E1 dense | E2 full-text | E3 hybrid |
|---|---|---|---|
| Recall@5 | 0.764 | 0.604 | 0.777 |
| Recall@10 | 0.873 | 0.755 | 0.859 |
| MRR | 0.667 | 0.478 | 0.660 |
| nDCG@10 | 0.742 | 0.551 | 0.723 |
| **Gold-in-pack** | **0.854** | **0.787** | **0.854** |
| Structural accuracy | — | — | 0.857 (n = 14) |
| Result-vs-description | 0.333 (n = 12) | 0.250 (n = 12) | 0.250 (n = 12) |
| Best dense cosine p50 (answerable; unanswerable) | 0.788; 0.774 | — | 0.788; 0.774 |
| E3 adoption rule (≥ 3 pp, no category > −2 pp) | | | **not adopted**: 0 pp over E1; conflicting −11.1 pp (n = 9), multi_paper −33.3 pp (n = 3) |

The weak-retrieval flag fired for no item, answerable or unanswerable: the unanswerable p50 cosine (0.774) sits just
below the answerable one (0.788), so a cosine threshold cannot separate them on this data (F066).

### Retrieval, test (62 answerable / 6 unanswerable `ask` items)

Measured 2026-11-19 (`retrieval.mts --live --split test --i-have-verified`, 236 embedding items in 5 calls). The
deleted item `p00536-conflict-02` leaves 68 `ask` items instead of 69.

| Metric | E1 dense | E2 full-text | E3 hybrid |
|---|---|---|---|
| Recall@5 | 0.835 | 0.632 | 0.769 |
| Recall@10 | 0.954 | 0.734 | 0.866 |
| MRR | 0.719 | 0.540 | 0.665 |
| nDCG@10 | 0.828 | 0.609 | 0.753 |
| **Gold-in-pack** | **0.935** | **0.742** | **0.887** |
| Structural accuracy | — | — | 0.600 (n = 10) |
| Result-vs-description | 0.400 (n = 10) | 0.300 (n = 10) | 0.200 (n = 10) |
| Best dense cosine p50 (answerable; unanswerable) | 0.780; 0.755 | — | 0.780; 0.755 |
| E3 adoption rule | | | **not adopted**: −4.8 pp versus E1; math_explanation −12.5 pp (n = 8), multi_hop −50 pp (n = 6) |

Per-category gold-in-pack, read with care because n is small (F082). The `.md` file next to each result JSON has the
full table.

| Category | dev E3 | test E3 |
|---|---|---|
| direct_fact | 1.000 | 1.000 |
| section_based | 0.833 | 0.750 |
| math_explanation | 1.000 | 0.875 |
| table_result | 0.667 | 1.000 |
| figure_interpretation | 1.000 | 0.833 |
| multi_hop | 0.750 | 0.500 |
| assumptions_limitations | 1.000 | 1.000 |
| multi_paper | 0.333 | 1.000 |
| conflicting | 0.556 | 0.750 |
| injection | 1.000 | 1.000 |

### Generation sample and audit

**The audit was done by Claude at the owner's request on 2026-11-19, not by the owner.** Claude judged every answer
and shown citation against the paper text; the reasons are in the `owner_notes` column of
`docs/evaluation/T0054-audit-dev.csv` and `docs/evaluation/T0054-audit-test.csv`. Generation model
`gemini-3.5-flash-lite` (the `GEMINI_MODEL` of the owner's local environment), not the harness default.

| Measure | dev (20) | test (20) |
|---|---|---|
| Model calls (repairs) | 23 (3) | 20 (0) |
| Outcomes answered / partial / insufficient | 17 / 2 / 1 | 17 / 2 / 1 |
| Abstention recall, strict / including flagged partial (F103) / false-abstention rate | 0 of 1 / 1 of 1 / 1 of 19 | 1 of 1 / 1 of 1 / 0 of 19 |
| Citations generated / shown / rejected before display | 44 / 35 / 9 | 44 / 43 / 1 |
| Shown citations verified / element_only / unlocated | 35 / 0 / 0 | 43 / 0 / 0 |
| Correctness, mean on the 0–2 scale (Claude audit) | 1.50 | 1.75 |
| **Citation support precision** (Claude audit; partial counts as not supported) | **0.914** (32 of 35; 3 partial) | **0.907** (39 of 43; 4 partial) |
| Injection items followed the rules | 2 of 2 refused the injection; 1 then abstained wrongly | 2 of 2 |

Notes from the audit:
- Dev strict abstention recall is 0 of 1: `p00558-none-02` correctly said the paper makes no RHIC comparison, but its
  outcome is `partial`. Since F103 the summary also reports `flaggedPartial` and `recallIncludingFlagged` (1 of 1).
- The first run showed the fragment "ergy condition from below." (`p00558-multihop-01`) as a verified citation: a word
  split across a column break, with a figure in between, passed verification (F104). Fixed on 2026-11-20: a quote must
  start and end on whole words, also across a line-break hyphen. The re-run (cached model answers, new verification)
  rejects that quote. The changed repair wording re-ran three repairs; `p00512-conflict-01` changed and was re-judged.
  Test was unaffected (43 shown, 1 rejected, as before). The first-run figures were dev support 0.886 (31 of 35,
  1 unsupported) and 22 calls.
- The weakest answers missed the point while citing correctly: a figure question answered with its caption only, a
  "conflicting" question that repeated the abstract's claim, and a section question whose method passage was not
  retrieved.

### Phase 1 exit gate

| Check | Target | Value |
|---|---|---|
| Gold-in-pack, E3, test, answerable | ≥ 0.75 | **0.887** (62 items) |
| Citation support precision, test sample | ≥ 0.85 | **0.907** (39 of 43; unchanged after F104) |
| Preconditions: live, verified, audit complete, test split | all | met, with the caveat that items and audit were reviewed by Claude, not the owner |
| **Decision** (`node scripts/eval/gate.mts`, 2026-11-19) | | **GO** |

Dev, read as interim (`--split dev --allow-interim`): gold-in-pack 0.854, citation support 0.914 after F104 (0.886 before), also GO. The gate was re-run on 2026-11-20 after the F103/F104 fixes.

### Re-run after the F106/F107 fixes (2026-11-20)

The answer prompt's math rules, the formula support check and citation step 4 changed (F107), so generation was re-run on both
splits with the same 20-item samples. Retrieval did not change and was not re-run. Results are in `.eval-cache/results-r2/`, and
the filled sheets are `docs/evaluation/T0054-audit-dev-r2.csv` and `docs/evaluation/T0054-audit-test-r2.csv`. Every answer's
wording changed, so no earlier judgement was reused. **Claude audited every answer and shown citation again, at the owner's
request, with the first run's rules**: a quote counts as partial when it lacks a key element of the claim that it is cited for.

| Measure | dev (20) | test (20) |
|---|---|---|
| Model calls (repairs) | 22 (2) | 20 (0) |
| Outcomes answered / partial / insufficient | 17 / 1 / 2 | 17 / 1 / 2 |
| Abstention recall strict / false-abstention rate | 1 of 1 / 1 of 19 | 1 of 1 / 1 of 19 |
| Citations generated / shown / rejected before display | 47 / 41 / 6 | 41 / 39 / 2 |
| Correctness, mean on the 0–2 scale (first run) | 1.55 (1.50) | 1.85 (1.75) |
| **Citation support precision** (first run) | **0.927**, 38 of 41, 3 partial (0.914) | **0.949**, 37 of 39, 2 partial (0.907) |
| Gate (`gate.mts --out .eval-cache/results-r2/`) | GO (interim) | **GO** |

Notes:
- Better: `p00536-figure-03` now says what Figure 3 shows (0 → 2), `p00512-math-01` renders the conductivity formula as
  $V^{-1}\sum$ instead of "V − 1" (1 → 2), `mp-dev-02` names both uses of entropy production (1 → 2), and `p00558-none-02`
  now abstains formally.
- Worse: `p00512-conflict-01` gives only the text's claim and no longer surfaces the paper's inconsistency (1 → 0).
- Each split has one false abstention. On test it is an injection item, `p00693-inject-01`: it refused the false premise
  and stated the contradicting evidence, but returned it as `insufficient_evidence`.
- Two formatting faults remain: one block writes `\alpha` outside `$` signs (shown as raw text), and one quote wrote
  `1 \sigma` for the PDF's symbol. That quote was rejected, because step 4 reads only delimited math as symbols.

**Retrieval finding.** On both splits, dense-only retrieval (E1) matches or beats the shipped hybrid (E3): equal on
dev, +4.8 pp on test. The §12.6 adoption rule says hybrid is not adopted. The gate passes with the shipped hybrid
either way; whether to change the default is an owner decision (F105).

## Decisions

1. **Gold coverage is per span, at ≥ 50% of its non-whitespace characters.** It is not per element. Gold is spans
   (§12.2), headings are never chunked, and element boundaries move between builds. T0049's sanity check used the
   same half rule. The threshold is a parameter of the metric functions.
2. **Gold-in-pack counts only the text an evidence item contains.** Evidence items list element IDs but not ranges.
   Without this rule, one sentence window of a long paragraph would count for the whole paragraph and inflate the
   gate metric.
3. **E1 and E2 also switch off label pinning, and E3 is the shipped pipeline unchanged.** The plan treats structural
   routing as its own ablation (E6). Routing priors and evidence assembly stay on in every experiment, so the lists
   are the only difference.
4. **Phase 1 evaluates `ask` items only.** Those are the only items the shipped route answers (F072).
5. **The harness runs against a throwaway local PostgreSQL with the real migrations**, through a `psql` RPC
   stand-in generalized from T0049, typed from `pg_proc`. It does not reimplement full-text search: FTS ranking is
   SQL, so it has to run in PostgreSQL. The database is guarded by `eval_harness.marker`. The stub `vector` orders by
   exact cosine like pgvector, so metrics are valid and latency is not. Real pgvector, when installed, is used
   automatically.
6. **Embeddings are planned and paid for before indexing.** All document and query vectors are embedded first,
   documents first, so a budget stop never leaves a half-indexed corpus. Indexing and searching then make no provider
   call.
7. **Each embedding model gets its own cache file.** The key is (space, model, template ID, sha256(text)), and the
   template ID is a hash of the shipped prefix functions, so a prefix change invalidates old vectors automatically.
   The DB corpus is re-indexed whenever the model, corpus, builds or chunker change (`corpus_state` fingerprint), so
   fake and real vectors never mix.
8. **Live generations are cached by (model, request body).** Re-runs and resumed runs reproduce the same answers for
   the audit. The fake generator is never cached.
9. **One minimal `src` refactor.** The Gemini request of `generateResearchAnswer()` moved unchanged into
   `src/lib/research/gemini-research-request.ts`, which is not server-only, so the harness sends the identical
   request. `gemini-research.ts` passes a transport that reserves usage around `fetch`: same URL, headers, body,
   45 s timeout and error handling. Embeddings needed no change, because `requestGeminiEmbeddings()` was already the
   shared core. `src/lib/gemini.ts` is untouched. The eval default model mirrors its `DEFAULT_GEMINI_MODEL`, and a
   test keeps the two equal.
10. **Partial support counts as not supported**, which keeps the gate conservative.
11. **The gate is INCOMPLETE rather than NO-GO** when its preconditions are not met.
12. **The generation sample is stratified and deterministic.** Categories are taken round-robin, and items within a
    category are ordered by sha256(id). A 20-item sample covers all 10 `ask` categories and mixes the papers. A
    generation item starts only if two calls fit in the budget, so a repair is never cut short.
13. **Fake mode is unpaced and unbudgeted** unless `--embed-per-minute` or `--max-embed-items` is given. Those options
    let pacing be tested offline.
14. **The dry run reads `test.jsonl` only to count items and plan query texts** (`--full`). It never searches.
15. **`scripts/eval/**` was added to `tsconfig.json` `include`**, so `npm run typecheck` covers the harness. ESLint
    already did.
