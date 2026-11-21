# Milestone 16 integration (T0038–T0054, Phase 1)

## Handoff / current status

**Accepted and merged (2026-11-20).** The owner accepted Milestone 16 (T0038–T0056 and T0059) with the open checks below still open. `origin/main` (the SEO commits `e898a81`, `ab4ca11`, `c83af7a`) was merged into the integration branch (`8954295`; no conflicts; lint, typecheck, 753 tests and build pass), and `main` was fast-forwarded to it. **Migration timestamps are kept as written** (`20261117120000`–`20261118160000`): all sort after `main`'s newest (`20261106120000`) and keep the DB-lane order, so the plan §17.1 rename would only churn about 30 references. The production migration has not been applied and needs a separate owner approval. Until then a production deploy is safe for the lesson app (it calls no new database object) but the research API routes, which the flag does not gate, would answer with database errors; the page itself 404s while `RESEARCH_WORKSPACE_ENABLED` is unset, and the daily sweep cron answers 503 without `CRON_SECRET`.

**Phase 2 (2026-11-18):** the owner chose to start Phase 2 before the T0054 gate numbers. T0055, T0056 and T0059 are integrated (see the merge table; 731 tests pass on the merged tree). Text coverage is 0.994–1.000 on all six benchmark papers and no element is `aligned` below 0.9 (`docs/verification/T0056.md`). T0057 (storing doc-v2 builds and rebuilding) waits for the owner: the T0054 baseline should be measured on doc-v1 first. The owner's figure decision and the Phase 2 cards are in `docs/Tickets.md`.

All Phase 1 tickets are merged into `codex/milestone-16-integration` (G5). Nothing is merged to `main`, pushed, deployed, or applied to any Supabase project. Every ticket was implemented by an agent in its own worktree, then reviewed, re-checked independently and merged here on 2026-11-17 and 2026-11-18. T0039 is accepted by the owner. T0042's schema is approved by the owner. T0054 is IN_PROGRESS: the live run was done on 2026-11-19 and the Phase 1 gate reads GO (test gold-in-pack 0.887, citation support 0.907), with the benchmark items and the answer audit reviewed by Claude at the owner's request rather than by the owner (`docs/evaluation/T0054-baseline.md`).

## Merge order

| Ticket | Branch | Merge commit |
|---|---|---|
| T0038 plan, T0039 spike | `codex/t0038-research-assistant-plan`, `codex/t0039-research-spike` | integration base |
| T0040 contracts | `codex/t0040-research-contracts` | merged 2026-11-17 |
| T0041 benchmark | `codex/t0041-research-benchmark` | `1555bf0` |
| T0042 paper tables | `codex/t0042-research-paper-tables` | merged 2026-11-17 |
| T0050 grounded answers | `codex/t0050-grounded-answers` | merged 2026-11-17 |
| T0052 viewer | `codex/t0052-research-viewer` | merged 2026-11-17 |
| T0043 job runner | `codex/t0043-ingestion-jobs` | `a3dba5e` |
| T0044 submission | `codex/t0044-research-submit` | `2158613` |
| T0045 sources | `codex/t0045-research-sources` | `c7a38db` |
| T0046 PDF layer | `codex/t0046-pdf-layer` | `b9e7930` |
| T0047 chunker | `codex/t0047-chunker` | `0f51a89` |
| T0048 embeddings | `codex/t0048-embeddings-index` | `8601001` |
| T0049 retrieval | `codex/t0049-retrieval` | `4eab9bf` |
| T0051 conversations | `codex/t0051-research-conversations` | `c768963` |
| T0053 workspace page | `codex/t0053-research-workspace` | `7e27009` |
| T0054 evaluation harness | `codex/t0054-research-eval` | `8808251` |
| T0059 math rendering (Phase 2) | `codex/t0059-math-rendering` | `31eb206` |
| T0055 LaTeXML structure layer (Phase 2) | `codex/t0055-html-layer` | `b54cbb9` |
| T0056 HTML↔PDF alignment (Phase 2) | `codex/t0056-align` | `7176659` |

## Conflicts and how each was resolved

- **Follow-up numbers at T0054.** T0053 and T0054 both added F076–F078 in parallel. T0053's F076–F079 were kept; T0054's rows became F080–F082, and the three references in `docs/evaluation/T0054-baseline.md` were renumbered to match.
- **Follow-up numbers at T0055.** T0055 (F083–F088) and T0059 (F090–F094) were given separate ranges in advance; the only conflict was both appending rows at the same place, resolved by keeping all rows in number order.
- **Whitespace check.** The T0055 HTML fixtures are verbatim byte slices of arXiv pages whose SHA-256 the tests check, so their trailing spaces stay. `.gitattributes` marks `fixtures/research/html/*.html -whitespace`, and `git diff --check main...HEAD` is clean again.
- No code conflicts occurred; the database lane was strictly sequential (one migration owner at a time, plan §17).

## Software checks (final tree, 2026-11-18)

| Check | Result |
|---|---|
| `npm run lint` | Pass, 0 warnings |
| `npm run typecheck` | Pass (now also covers `scripts/eval`) |
| `npm test` | 668 of 668 pass |
| `npm run build` | Pass; one warning, the known F014 ("Package pdfjs-dist can't be external") |
| `git diff --check main...HEAD` | Clean |

**Database:** each ticket's `verify.sql`, `behavior.sql`, concurrency script, and down/re-apply ran on a throwaway local PostgreSQL 18 (UTF-8 from T0047 on), with every earlier ticket's behavior script re-run on the same database. pgvector is not installed locally, so T0048–T0051 used a stub `vector` type (T0049 added a SQL `<=>`). Each cluster was deleted afterwards.

## Migrations added (not applied anywhere)

`20261117120000_research_paper_tables`, `20261117130000_ingestion_jobs`, `20261118120000_document_builds`, `20261118130000_chunk_sets`, `20261118140000_embeddings_index`, `20261118150000_hybrid_search`, `20261118160000_research_conversations`. Timestamps are finalized at merge to `main` (plan §17.1).

Two of them change objects that already exist in production:
- `20261118140000_embeddings_index` widens the `ai_usage_windows.window_kind` check (adds `embed_minute`, `embed_day`) and replaces `fail_ingestion_step` (adds `defer`).
- `20261118120000_document_builds` adds a unique constraint to `source_files` and the deferred FK on `paper_versions.active_build_id`; both tables are new in this milestone.

## Hosted disposable-project results (2026-11-19, in progress)

Project `m16-disposable`, ref `bgqgvjfwqqbageztlaoa` (us-west-1, Free), reached only through a Supabase MCP pinned to that ref. Production was not contacted. PostgreSQL 17.12, pgvector 0.8.2 in `extensions`.

- **Starting state:** public schema, Storage buckets and `auth.users` were all empty before any write.
- **Migrations:** all 17 applied through the MCP, unmodified, one transaction each. `paper_folders` was recorded before `saved_generation_versions`, `arxiv_paper_ingestion` and `content_flags` (a parallel-call collision rolled those three back, and they were then re-applied in order). `paper_folders` depends only on `paper_workspaces`, so the resulting schema is unchanged. MCP migration versions are apply timestamps, not the file timestamps.
- **Schema fidelity:** a per-object fingerprint of the public schema (function bodies and settings, columns and defaults, constraints except PostgreSQL 18's NOT NULL rows, indexes, triggers, comments, RLS flags, grants to PUBLIC/anon/authenticated/service_role, seed rows, buckets, storage policies, the cron job) matches a local PostgreSQL 18 build of the same files. The only difference is that the vector column prints as `vector(768)` on hosted and `extensions.vector(768)` with the local stub.
- **verify.sql:** T0042 run in full, every expected result met. T0043, T0046, T0047, T0048, T0049 and T0051 run unchanged with each query's JSON result hashed: 46 of 48 hashes equal the local build; the two others (T0048 query 8, T0049 query 5) differ only in that same schema-qualified display.
- **behavior.sql:** T0044 and T0045 passed in full on hosted (run unchanged without the psql meta-commands; each in one transaction that was rolled back, and the tables were empty afterwards). The owner approved the rest, but the Supabase MCP declined every script that contains a `delete` or `drop`, even one that only drops its own probe function: T0042 (twice) and T0049 were declined, so T0043, T0046, T0047, T0048 and T0051 were not attempted. In T0049, four inline `\gset` endings would need to become plain `;`.
- **Dashboard SQL editor is not usable for these scripts:** pasting T0042 there failed with 42P01 on its own probe table, and a four-line test (`begin; create table …; select to_regclass(…); rollback;`) failed the same way, although the same lines work through the MCP. The editor does not run a multi-statement script in order in one session. Nothing from either run remained in the database.
- **Owner decision (2026-11-19):** accept the risk and move on; problems found later get fixed then. The checks below are skipped by that decision, not passed. Revisit at least the T0048/T0049 pgvector behavior and T0049 latency before the production apply.
- **Skipped (not run):** the remaining seven behavior scripts above, the `concurrency.sh` scripts and T0049 `latency.sql` (they need direct psql access; no `~/.pgpass` exists), and `down.sql` with re-apply. A psql connection to the disposable project would unblock all of these.

## Checks still waiting for a human

One disposable Supabase project and one Vercel preview can cover all of these. Never production.

1. **Hosted database (disposable project):** apply all migrations; run each ticket's `verify.sql`, `behavior.sql`, concurrency script, `down.sql` and re-apply for T0042–T0051 (skip `local-stubs.sql` and the stub vector). This also covers PostgreSQL 17.11 and real pgvector.
2. **pgvector-specific (T0048, T0049):** the checks in `docs/verification/T0048.md` (parser, `<=>`, storage size, NaN and wrong-dimension refusals) and T0049's `latency.sql` for the p95 < 100 ms acceptance at ~500 chunks.
3. **Storage (T0045):** the two-account check in `docs/verification/T0045.md` (one object per hash, signed URL expiry, stored vs arXiv delivery).
4. **Vercel preview:**
   - T0043 `after()` hand-off with `preview-diagnostic.patch` on a throwaway branch;
   - T0046 server pdf.js;
   - T0047/T0048 a full ingestion of a CC BY paper to `askable`;
   - T0051 live ask, replay, cancel, logs;
   - T0053 Scenarios 1 and 9, the flag-off 404, arXiv-mode cross-origin loading, keyboard and VoiceOver. (Scenario 9 steps 1–3, 5, 7, 8 and the keyboard path passed locally on 2026-11-20; see T0053.)
5. **Phone:** T0052 touch test. A 375 px touch-emulation pass and an accessibility-tree read were done by Claude on 2026-11-20 (local, see T0052/T0053/T0059); a real iOS/Android device and VoiceOver's speech are still for a human.
6. **Benchmark:** the T0041 items were reviewed by Claude at the owner's request on 2026-11-19, not by the owner (195 remain: 136 kept, 59 fixed, 1 deleted; see the verification record in `fixtures/research/benchmark/README.md`). The T0054 live run and both audits were then done by Claude (gate GO; see `docs/evaluation/T0054-baseline.md`). The owner may spot-check `docs/evaluation/T0054-audit-test.csv`.
7. **T0059 math:** done locally by Claude on 2026-11-20: a real answer rendered two KaTeX formulas, the source toggle worked, and the stored answer rendered the same after reload. The model wrote math in words until asked for LaTeX (F107). VoiceOver's speech and a real phone remain.
8. **T0056:** review F095–F102 and the fixed confidences for inferred regions; after T0057, look at equation and figure boxes in the viewer.
9. **T0055 element rules:** review F083–F088 (header rows, inline math as glyphs, SVG text, aligned-equation LaTeX, parse time, dropped reference links).

## Owner actions

- Set Preview (and later Production) values for `INGESTION_HMAC_SECRET` and `CRON_SECRET` (`openssl rand -hex 32` each) and enable Protection Bypass for Automation for the preview checks.
- Set `RESEARCH_WORKSPACE_ENABLED=true` only where the workspace should appear.
- Review the decisions listed in each `docs/verification/T00xx.md`; approve the production migration separately.
- Owner decisions 2026-11-20: F105 keep hybrid retrieval; F082 accept the 2-paper test split for the beta gate; F046 keep stored NC delivery while free, and before any payments ticket move NC versions to arXiv delivery or get a legal opinion.

## Defaults applied without an explicit owner decision

These were set during integration and should be confirmed or changed at review:
- Reference chunks are not embedded (T0048; saves ~42% of embedding quota; they stay findable by keyword search).
- Embeddings are paced at 50 items per clock minute and charged to the project, not to the account that triggered them (T0048).
- Each question costs one item of the project embedding budget for its query embedding (T0049).
- G1 is applied as written: CC BY, BY-SA, BY-NC*, CC0 served from storage; BY-ND, arXiv licenses and unknown licenses load from arXiv (T0045).
