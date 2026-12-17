# Milestone 15 integration (T0029–T0037)

## Handoff / current status

Branch `codex/milestone-15-integration`, created from `1424301` (the Milestone 15 planning commit) on 2026-11-06 by an agent in its own worktree. It combines the nine ticket branches below with `git merge --no-ff`. The work was merging, conflict resolution and the minimal glue edits listed here. No features were added and nothing was refactored. The branch is not pushed or merged into `main`, and no existing branch was modified. No production change was made, no `.env*` file was edited, no live Gemini or Supabase call was made, and no browser preview was used. No dependencies were added.

Each ticket stays at VERIFY. `docs/Tickets.md` keeps every ticket's own VERIFY status line (T0029–T0037).

## Merge order

| # | Branch | Merge commit | Result |
| --- | --- | --- | --- |
| 1 | `codex/t0029-section-outline` | `44a6162` | Clean |
| 2 | `codex/t0030-usage-estimate` | `03a580c` | Clean |
| 3 | `codex/t0031-content-flags` | `bdd9bf3` | Clean |
| 4 | `codex/t0032-paper-synthesis` | `ffa7d51` | Clean |
| 5 | `codex/t0035-paper-summary` | `f75b6b5` | Clean |
| 6 | `codex/t0036-delayed-recheck` | `7bd6791` | Clean; typecheck passes, 271 tests pass at this point |
| 7 | `codex/t0033-grade-challenge` | `0f099de` | Conflicts (below) |
| 8 | `codex/t0034-before-you-read` | `2807b05` | Conflicts (below) |
| 9 | `codex/t0037-figure-questions` | `1472915` | Conflicts (below) |

The final commit, `chore(m15): integrate T0029-T0037`, adds this document, the semantic glue edits and their test.

## Conflicts and how each was resolved

### T0033 (grade challenge), merged after T0036

- **`src/components/paper-synthesis.tsx` (not predicted by the trial run).** T0036 exported `GradeView` so the re-check comparison can reuse it. T0033 added an `original` prop, which holds the pre-challenge grade. Resolved by keeping T0033's signature and T0036's `export`. The T0036 caller in `src/components/paper-recheck.tsx` now passes `original={null}`, because a re-check grade has no challenge. This one-prop change was needed to compile, so it is part of the merge commit.
- **`src/components/paper-upload.module.css`.** Kept both T0031's `.checkpointFlags` and T0033's `.checkpointChallenge`.
- **`src/components/paper-upload.tsx`, checkpoint block.** Kept both:
  - T0031's flag row (`feedbackAttemptId` via `findGradedAttemptId`, plus the `flags` element);
  - T0033's challenge panel (`attempt` via `findAttemptForAnswer`, `recordGrade`, `challengePanel`).

  Both render outside the question's atomic live region, in this order: `{flags}{challengePanel}{followUp}`. The two attempt lookups stay separate. Each ticket's helper is unchanged and tested on its own, and merging them would be a refactor.
- **Auto-merged and checked by hand:** `src/lib/paper-workspaces-store.ts`, `src/lib/paper-workspaces.ts`, `src/lib/synthesis.ts`.
  - `saveWorkspaceProgress` now applies T0036's `preserveClosedRecheck` first. T0033's retry loop then applies `withServerOwnedProgress` (`preserveServerChallenges`).
  - `preserveServerChallenges` spreads the incoming synthesis, so a closed re-check survives. A retry happens only after a challenge write, which doesn't touch `recheck`.

### T0034 (Before you read)

- **`src/lib/paper-workspaces.ts`.** `WorkspaceProgressSchema` now has every optional field: `outline` (T0029), `synthesis` (T0032, holding `recheck` from T0036 and per-answer `challenge` from T0033), and `orientation` (T0034). T0037's figure history lives inside `sections[].readerQuestions[].figure` (`ReaderQuestionEntrySchema`), so the progress schema needed no extra field for it. The `attemptId` field from T0033 on `WorkspaceAnswerSchema` is kept.
- **`src/components/learning-toolbar.tsx`.** Kept every button: Outline, Synthesis (optional, with its label), Before you read, and Passage. Both props are in `Props` and in the destructuring.
- **`src/components/paper-upload.tsx`.**
  - Imports: both.
  - State: both `synthesisPaperId`/`recheckResultPaperId` and `orientationPaperId`.
  - Toolbar: both `onOpenSynthesis`/`synthesisLabel` and `onOpenOrientation`.
  - Panels: T0034's `panelOpen` replaces the separate `!outlineOpen && !synthesisOpen` checks. It is now `outlineOpen || synthesisOpen || orientationOpen`, and `orientationOpen` also requires `!synthesisOpen`, so only one panel replaces the lesson area at a time.
  - `originalOpen`, `splitEligible`, the toolbar, the re-check workspace prompt and the lesson area all use `!panelOpen`.
- **Auto-merged:** `src/lib/gemini.ts` (orientation call).

### T0037 (figure questions)

- **`src/lib/gemini.ts`.** Both new single-call functions are kept whole: `generatePaperOrientation` (T0034) and `answerFigureQuestion` (T0037). Git had interleaved the two function bodies, so each was rebuilt from its own side.
- **`src/components/paper-upload.tsx`, imports.**
  - `PdfViewer` with `type FigureAskRenderer` (T0037);
  - `paperSummaryHref` and `PaperSummary` (T0035);
  - `FigureQuestion` (T0037);
  - `ContentFlag`, `ContentFlagsProvider` and `findGradedAttemptId` (T0031).
- **Auto-merged:** `src/components/reader-questions.tsx`, which combines T0031's reader-answer flag with T0037's figure entries, and `src/components/pdf-viewer.tsx`.

## Semantic glue edits (not flagged by git)

T0033 makes a completed challenge's re-grade the **score of record**, but T0035 and T0036 were built in parallel and read the original grade.

1. `src/lib/synthesis-recheck.ts`, `chooseRecheckPart`: picks the re-check part using `synthesisGradeOfRecord`. A part raised by a challenge is no longer treated as the lowest.
2. `src/lib/synthesis-recheck.ts`, `recheckGradingTarget`: the `previous` grade the re-check is compared with is the score of record. The original grade is kept as a fallback only when there is no grade of record.
3. `src/lib/paper-summary.ts`, `summarizeSynthesis`: each part's grade is `synthesisGradeOfRecord`. This matches `synthesisScore`, which T0033 already updated, so the page's per-part grades now add up to its total. This covers both the summary page and "Copy as Markdown".
4. `src/lib/paper-summary.ts`, `selectWeakSpots`: uses `attemptGradeOfRecord`, matching T0033's Results page (`summarizePaperAttempts`).
5. `src/components/paper-recheck.tsx`: `original={null}` on `GradeView` (described under the T0033 conflict; it is in the merge commit).
6. `src/components/paper-upload.tsx`: `orientationOpen` excludes `synthesisOpen`, and `panelOpen` includes `synthesisOpen` (described under the T0034 conflict; it is in the merge commit).
7. `src/lib/paper-summary.ts` and `src/components/paper-summary.tsx` (owner-approved after the integration commit): while a T0036 re-check is due or postponed, the summary hides every earlier synthesis answer, as the workspace hides the synthesis panel. `summarizeSynthesis` takes an injected `now` and returns no parts plus `hiddenForRecheck: true`. The page and "Copy as Markdown" show the status line and score, then `SUMMARY_TEXT.hiddenForRecheck` in place of the parts. Answers show again once the re-check is answered or dismissed.

New test file `tests/milestone-15-integration.test.mts` (4 tests) covers glue edits 1–4. All four fail without the glue edits and pass with them. Glue edit 7 is covered by two tests in `tests/paper-summary.test.mts`: answers are hidden when the re-check is due (with and without a draft) or postponed, and shown when it is not yet due, answered or dismissed.

## Software checks (final tree)

Run on 2026-11-06 with Node 24.21.0 and `npm ci`. There is no `.env.local`. Re-run after glue edit 7 with the same results apart from the test count.

| Command | Result |
| --- | --- |
| `npm run lint` | Pass (`--max-warnings=0`) |
| `npm run typecheck` | Pass |
| `npm test` | Pass, 317 / 317 (249 after merges 1–6 in the trial run, 271 at merge 6 here because of merge order, 290 after T0034, 311 after T0037, plus 4 glue tests, plus 2 for glue edit 7) |
| `npm run build` | Pass. Lists `/api/flags`, `/api/orientation`, `/api/synthesis`, `/api/synthesis/recheck`, `/api/challenges`, `/api/ask/figure` and `/dashboard/papers/[paperId]/summary`. The known pdfjs-dist "can't be external" warning (F014) is unchanged |

Intermediate checks: `npm run typecheck` and `npm test` passed after each conflicting merge (271, 290 and 311 tests).

## Not reconciled (owner decision needed)

- **The summary page omits figure context.** It shows a T0037 figure question's answer but not "Asked about a region of PDF page N" or the "Read from the figure" text. Nothing breaks: the answer and its evidence still show. Adding the figure context would be new summary UI.
- **The T0030 estimate leaves out the newer optional calls.** It counts lessons, checkpoints, grading and the synthesis only. It does not include T0034 orientation (1 call), T0033 challenges or T0037 figure questions. That matches T0030's "optional calls not counted" design, so nothing was changed.

## Checks still waiting for a human

All of them need the signed-in app with Supabase, and most need Gemini. See each ticket's file:

- T0029: `docs/verification/T0029.md`, "Pending human checks". Covers outline on import, skip/merge persistence, merged-row lessons, bad-split warning, older papers and two tabs.
- T0030: `docs/verification/T0030.md`, "Pending human checks". Covers the estimate line and the days figure at limit 60.
- T0031: `docs/verification/T0031.md`, "Not run / pending human". Covers applying the migration, RLS and grants, cross-account isolation, each flag surface, keyboard and themes, and the missing-migration message.
- T0032: `docs/verification/T0032.md`, "Pending human checks" and "AI quality".
- T0033: `docs/verification/T0033.md`, "Pending human checks" and "AI quality".
- T0034: `docs/verification/T0034.md`, "Pending human checks" and "AI quality".
- T0035: `docs/verification/T0035.md`, "Pending human checks". Covers print in light and dark, and Copy as Markdown.
- T0036: `docs/verification/T0036.md`, "Pending human checks" and "AI quality". Covers the injected-clock flow, dismiss, postpone and the comparison.
- T0037: `docs/verification/T0037.md`, "Not run / pending human". Covers box selection by pointer, keyboard and touch, crop accuracy, the size error, one meter request and AI quality on real figures.

Integration-specific checks that also need the signed-in app:

1. Answer a checkpoint question and check the order below it: the flag row, then "Rubric used for this grade" with the challenge control, then the follow-up box. The question and feedback flags and "Challenge this grade" should all work.
2. Challenge a synthesis grade so it rises, complete the synthesis, and move `completedAt` back 3+ days. The re-check should pick its part by the re-graded scores and compare with the re-grade. While the re-check is waiting, the summary page should show the status line, the score and the hidden-answers notice, but no synthesis answers, on screen and in "Copy as Markdown". After the re-check is answered, the summary page should show the answers again, with the re-grade for the challenged part.
3. With a paper open, use the toolbar to open Outline, Synthesis and Before you read one at a time. Each should replace the lesson area, and closing it should bring the toolbar back.
4. On an original PDF page, ask a figure question while content flags are loaded. The figure answer in "Your questions" should show its flag button.

## Owner actions

- Approve and apply the T0031 migration `supabase/migrations/20261106120000_content_flags.sql`: local or staging first, then production.
- Set `AI_ACCOUNT_DAY_LIMIT=60` in Vercel Production and redeploy (T0030). Leave the other limits unchanged.
- Review T0028 (`codex/t0028-hugrpt-brand`), which is not part of this integration.

## Cross-cutting follow-up (recorded, not changed)

`src/proxy.ts`'s `matcher` does not include the new routes `/api/flags`, `/api/orientation`, `/api/synthesis`, `/api/synthesis/recheck`, `/api/challenges` and `/api/ask/figure`. The pre-existing `/api/ask` isn't in it either. Each route calls `requireApiUser()` itself, so they are not unauthenticated. They do skip what the proxy adds: the `Cache-Control: private, no-store` response header and the Supabase session-cookie refresh (`getClaims`). The matcher was not changed.

## Production deployment (2026-11-16, owner-approved)

The owner approved applying `20261106120000_content_flags.sql` to production Supabase, setting `AI_ACCOUNT_DAY_LIMIT=60`, pushing `main` and running the signed-in production checks. No application code was changed. **The checks stopped at the first failure (T0034 step 1, below), as the owner instructed.** Production was not broken, so no rollback was done.

### Database (production `Exposure` project, `bkkoqjznnnxoybfrsssy`)

- **Backup first (22:32 PST).** Saved to the gitignored local `backups/` folder (mode 600): `prod-public-schema-20261116-223259.sql` (public schema), `prod-public-data-20261116-223259.sql` (data-only `INSERT`s, 94 rows: `ai_usage_windows` 56, `arxiv_request_gate` 1, `paper_folder_items` 1, `paper_folders` 1, `paper_generation_versions` 22, `paper_workspaces` 4, `question_attempts` 9) and `prod-public-full-20261116-223259.dump` (custom format, 7 table-data entries). `pg_dump` warned that `paper_folders` has a circular (self-referencing) foreign key, so restore the data-only file with triggers disabled, or use the full dump.
- **Pre-check.** PostgreSQL 17.11. `public.content_flags` did not exist. It was the only migration on `main` not already applied; `20261105160000_paper_folders.sql` was applied on 2026-11-05.
- **Applied** with `psql --single-transaction -v ON_ERROR_STOP=1`: CREATE TABLE, CREATE INDEX, ALTER TABLE, REVOKE, GRANT, COMMENT. No migration-history row was inserted (the project has no CLI history, as before).
- **Checks afterwards.**
  - **RLS:** `content_flags` has `relrowsecurity = true` and 0 policies. RLS is still on for all 8 public tables.
  - **Grants:** only `postgres` (owner) and `service_role`, the same as `paper_workspaces`. `has_table_privilege` is false for `anon` and `authenticated` SELECT, and true for `service_role` INSERT.
  - **Constraints:** all 10 present (primary key, `content_flags_one_per_item`, `content_flags_single_item_index`, the check constraints, and the foreign keys to `auth.users` and `paper_workspaces`).
  - **Data API:** `GET /rest/v1/content_flags` with the publishable key returned 401 `42501 permission denied for table content_flags`.
  - **Other tables:** row counts unchanged.

### Vercel

- **`AI_ACCOUNT_DAY_LIMIT`:** changed from 40 to 60 (Production only, Config type). Vercel asked for an emailed verification code, which the owner entered. The other limits are unchanged.
- **Push:** `main` pushed `f7afbdf..f52147b` (23 commits). Vercel built Production from `main` @ `f52147b` ("docs: accept T0028-T0037 and record merged state"), Ready in 41 s. The build log was not opened.
- **Rollback target:** the previous Production deployment, `main` @ `f7afbdf` (Nov 5, "docs: mark T0026 and T0027 complete").
- **Production domain has changed.** The project's only domain is now **`hugrpt.vercel.app`** (from the T0028 rebrand; "Valid Configuration"). `research-paper-tutor.vercel.app` now returns `404 DEPLOYMENT_NOT_FOUND`, but `docs/Deployment.md` still lists it. The Supabase Auth Site URL and redirect allowlist were not checked against the new host. Password login works, but confirmation and recovery emails depend on that allowlist.

### Signed-out production checks (`https://hugrpt.vercel.app`): pass

- **Vercel Authentication:** without a Vercel session, every path returns 302 to `vercel.com/sso-api`.
- **Through the owner's Vercel session:**
  - `/dashboard` redirects to `/login?next=%2Fdashboard`.
  - Login-required routes return 401 `AUTH_REQUIRED` with `Cache-Control: private, no-store`: `GET`/`PUT`/`DELETE /api/flags`, `GET /api/papers`, `GET /api/usage`, and `POST /api/orientation`, `/api/synthesis`, `/api/synthesis/recheck`, `/api/challenges` and `/api/ask/figure`.
  - `/dashboard/papers/x/summary` redirects.
  - `/api/internal/database-check` and `/api/internal/gemini-check` return 404.
  - `/data-handling` returns 200.

### Signed-in production checks (owner account; the owner logged in, Claude entered no credentials)

| Check | Result |
| --- | --- |
| T0030 step 3, limit 60 | **Pass.** `GET /api/usage` returned `limit: 60`, `used: 0`; the usage ring showed 60. |
| T0029 step 1, outline on import, no AI call | **Partial pass.** Importing `1412.6980` (Adam) found no LaTeX source and used the PDF fallback, which produced one "Full text" section. The outline opened before any lesson, and the usage ring stayed at 60. References skipping could not be checked because the paper has a single section. |
| T0029 step 6, bad-split warning | **Pass (arXiv case).** "The sections may not have been detected well… split into only 1 section for about 9,571 words" was shown. No arXiv suggestion appeared, which fits, because this is already an arXiv import. The PDF-upload case was not run. |
| T0030 step 1, estimate line | **Pass.** "About 10–14 AI requests for 1 section and the final synthesis, roughly 1 day at your daily limit of 60." |
| T0034 step 1, layout | **Pass.** The "Before you read" card appeared above the outline. |
| **T0034 step 1, "Show orientation"** | **FAIL.** Two attempts each used one AI request (60 → 59 → 58). Both returned 502 `GEMINI_INVALID_RESPONSE`, and the UI showed "The orientation could not be checked against the paper. Try again." No orientation was saved. |

**Root cause of the T0034 failure (confirmed 2026-11-16, recorded as F032).**
- **Input.** This paper came in through the PDF fallback as one "Full text" section, so `selectOrientationSource` sends only its first 2,995 characters and no introduction excerpt.
- **Reproduction.** A local script sent that exact excerpt with the production prompt, schema and settings to Gemini (`gemini-3.5-flash-lite`, local key, outside the app's usage counter) 3 times. Each time the response was HTTP 200, `finishReason` was STOP, and JSON parsing and the Zod schema passed. Each time `quoteInTexts` rejected the quote, which was the abstract's first sentence copied correctly: "We introduce Adam, an algorithm … lower-order moments."
- **What breaks the match.** The stored text is `We introduce   Adam , an algorithm … lower-order mo-\nments.` `quoteInTexts` only applies NFKC and collapses whitespace, so two PDF artefacts each fail the match on their own:
  - the space pdf.js leaves before the comma after the italic "Adam" (`Adam ,` vs `Adam,`);
  - the line-end hyphen (`mo-\nments` vs `moments`).
- **Spread.** The excerpt has 5 line-end hyphen breaks and 3 spaces before punctuation. The arXiv HTML import of `1706.03762` has none, so this hits PDF-derived text: PDF fallback imports and likely PDF uploads.
- **Existing fix pattern.** The T0009 guide matcher (`src/lib/guides.ts:54-87`) already handles both artefacts: it joins wrapped hyphens, lowercases, and reduces punctuation to spaces. Applied to the same quote, it passes, and it still rejects a made-up quote.
- **Cost to learners.** Every failed attempt spends one AI request.

No code was changed during the deployment. The fix is T0082, accepted and merged to `main` as `1238cad` and deployed on 2026-11-16 (`d325aaa`). After deployment, the Adam orientation succeeded on its first try and survived a reload, which means T0034 steps 1 and 2 now pass in production (`docs/verification/T0082.md`).

**Not run (stopped after the failure):** all remaining steps in T0029–T0037 and integration checks 1–4. Steps that need local-only setup would not have run on production anyway: a bad `GEMINI_API_KEY`, a low local limit, editing `completedAt` in a local database, a real touch drag, print preview, and a second account for isolation. The built-in browser also dismisses `window.confirm` silently, which affects steps such as T0034 step 5 (Regenerate).

**Production data left by the checks:** the owner account now has a saved workspace for "Adam: A Method for Stochastic Optimization" (`d71b81b1…`) with no orientation, and 2 AI requests were used today.
