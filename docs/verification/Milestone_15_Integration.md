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
