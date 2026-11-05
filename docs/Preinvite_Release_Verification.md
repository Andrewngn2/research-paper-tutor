# Preinvite release candidate verification

Date: 2026-10-21 (America/Los_Angeles)

Candidate: `codex/preinvite-release-candidate`, integrating T0019 through T0023 and the focused Gemini 402 handling. This branch is a protected Vercel Preview and has not been merged to `main` or promoted to production.

## Checks completed

- Fresh offline dependency install: `npm ci --offline --ignore-scripts --no-audit --no-fund` passed.
- `npm run lint`, `npm run typecheck`, `npm test` (81 tests), `npm run build`, and `git diff --check` passed on the combined branch.
- Local production server: `/` and `/data-handling` returned 200; signed-out `/dashboard` redirected to login; signed-out attempt deletion failed closed with 503 when Auth configuration was absent; `/api/internal/database-check` returned 404 outside development.
- Vercel built the candidate as Preview deployment `yvXVDWTSkLReAoeptS2yX7JreXmR` with Ready status. In its signed-in protected preview, `/` and `/data-handling` rendered; `/dashboard` redirected to login because Preview has no Supabase environment variables. This checks deployment and fail-closed behavior, not a live authenticated learning flow.
- T0023's corrected migration at `81c2147` built as a separate Ready Preview. No Supabase migration was applied to the existing production project.
- After integrating the focused Gemini 402 handling, `npm run lint`, `npm run typecheck`, `npm test` (82 tests), `npm run build`, and `git diff --check` passed again on the combined branch. The new handling has not yet been exercised in a configured Vercel environment.

## Release gates still open

1. **Gemini learning flow:** In the protected production deployment of T0019, the approved `fixtures/papers/sample-paper.pdf` extracted into seven sections. Guide generation for Front matter and Abstract returned HTTP 502, blocking questions, grading, saved progress, and educational-quality review. Vercel logs confirmed outbound Gemini `generateContent` requests. A local plain-text request using the same owner-provided key returned HTTP 402 `RESOURCE_EXHAUSTED`: the Gemini project's Prepay credits are depleted. The focused error-mapping change has local coverage but is not deployed to production. Restore the project billing state and complete the sample-paper flow before acceptance.
2. **Database ownership, quotas, deletion, and retention:** The existing Supabase production `public.question_attempts` table has five legacy rows, RLS enabled, and no `owner_user_id` column. A disposable non-production project is required to apply T0020, T0021, and T0023 migrations and verify two-account isolation, cross-instance quota behavior, deletion, and daily retention. No migration or destructive test was run on production.
3. **Preview credentials:** The Vercel Preview environment has no Supabase or Gemini variables. It cannot run the combined authenticated flow until connected to a non-production Supabase project and a suitable Gemini key.
4. **Signup and recovery email:** Production Supabase Auth Site URL and exact Vercel callback redirects were configured. Custom SMTP, sender-domain DNS, external mailbox delivery, confirmation, and recovery have not been verified. Supabase's default SMTP is not an accepted external-user sending setup.
5. **Final release:** After the above checks pass, review the integrated diff, merge to `main`, deploy the accepted commit, run a production smoke test, and then mark tickets COMPLETE and update `docs/Repo_Current_State.md`. Keep invitation access closed until those checks pass.

Software correctness and AI educational quality are separate gates. Passing a build or structured-output unit test does not establish that the guide, questions, or feedback are useful and grounded in the paper.

## 2026-11-04 update: T0024/T0025 integrated

Integration branch: `codex/release-candidate-t0019-t0025` (release candidate plus T0024 saved workspaces and T0025 arXiv ingestion). T0024's cached-generation routes now pass the verified user ID into every Gemini call, so T0021 usage reservations run before each provider request; usage errors return 429/503 on those routes. The duplicate `202610210001` migration version was renamed to `202610210002_attempt_retention_and_deletion.sql` (neither had been applied to any hosted project). The data notice now covers saved papers, generated materials, drafts, optional private PDF storage, and arXiv retrieval, and says attempt deletion does not remove them (F012).

Checks on this branch: 103/103 tests, typecheck, lint, build, and `git diff --check` passed. On a local PostgreSQL 18 database with stub Supabase roles, auth, storage, and `pg_cron`, all eight migrations applied in order. Browser roles had no table or function privileges, and RLS was enabled on all five public tables. Twenty parallel usage reservations with an account limit of five accepted exactly five; a second account received an independent five; the project counter was ten. Generation claims and the arXiv lease each admitted exactly one of ten parallel callers. The retention job was registered with the 90-day delete. This does not replace the hosted non-production checks in gate 2.

Gate changes: **Gate 1** is partially unblocked. A live Gemini question request succeeded on 2026-11-04 with the local key, but the deployed sample-paper flow has not been repeated. **Gates 2–5** are unchanged and still need the owner: a non-production Supabase project with credentials, Preview environment variables, custom SMTP and DNS, and approval to merge and deploy.

### Signed-out browser smoke test (2026-11-04, local production build `npm start`, no Supabase configuration)

- `/` and `/data-handling` returned 200. Signed out, `/dashboard` redirected (307) to `/login?next=%2Fdashboard&auth=unavailable`.
- `POST /api/arxiv`, `/api/questions`, `/api/guides`, `/api/grade`, `DELETE /api/attempts`, `GET /api/papers`, and `GET /api/questions` failed closed with 503 `AUTH_UNAVAILABLE` and no internal detail. `/api/internal/database-check` and `/api/internal/gemini-check` returned 404.
- **Defect found and fixed:** `/data-handling` text was `#292a28` on the site's `#080808` background, a 1.39:1 contrast ratio that was effectively unreadable. It now uses the theme text colors: 18.37:1 for headings and links, 10.1:1 for body text. The dashboard disclosure box (light `#f7f1e5` background) had no text color of its own; it is now `#2b2418` (13.64:1). It was not viewed in the signed-in dashboard.
- At 375px, `/`, `/login`, and `/data-handling` had no horizontal scrolling; login inputs are labelled; no console errors.

## 2026-11-04 production database migration (owner-approved)

The owner explicitly approved using the production `Exposure` project (`bkkoqjznnnxoybfrsssy`) for the remaining checks. Before the change, a read-only inspection found only the T0011/T0012 schema, no `supabase_migrations` history table (earlier migrations were applied by SQL Editor), 6 `question_attempts` rows (all legacy browser-profile owners, oldest 2026-10-06), 1 Auth user, and `pg_cron` available but not installed. A schema dump and data-only `INSERT` backup of all 6 rows were saved to the gitignored local `backups/` folder (mode 600) before any change.

Applied, each in its own transaction with stop-on-error: `202610200001_account_owned_attempts`, `202610210001_ai_usage_limits`, `202610210002_attempt_retention_and_deletion`, `20261028194655_saved_paper_workspaces`, `20261028194754_saved_generation_versions`, `20261105023113_arxiv_paper_ingestion`. All succeeded and all 6 rows were preserved. No history rows were inserted, because the project has no CLI migration history; record future applications here or adopt the CLI deliberately.

Post-migration checks on production: `anon` and `authenticated` have no table privileges and no execute on app functions; RLS is enabled on all five public tables. The `paper-originals` bucket is private (20 MiB, `application/pdf`) with the restrictive server-only policy. The retention job runs daily at `0 2 * * *` and is active; the oldest current attempt will be removed by it around 2027-01-04. Service-role smoke tests of `reserve_ai_usage`, `acquire_arxiv_request`, and `claim_paper_generation` ran inside a rolled-back transaction and left no rows. Direct Data API calls with the publishable key returned 401/42501 for every table and for `rpc/reserve_ai_usage`; listing `paper-originals` returned an empty list.

### Signed-in local checks against production Supabase (2026-11-04, owner account, local `npm start` build)

The owner signed in through the app's login page in the built-in browser; Claude did not enter credentials. Gemini calls used the local key.

- **T0025:** A non-arXiv URL was rejected in the UI with the supported-format message, and nothing was saved. Importing `https://arxiv.org/abs/1706.03762` showed retrieval stages, resolved v7 via HTML, saved the paper with title, authors, abstract, a "Full text · arxiv html" label and an arXiv link, and auto-selected "7 Conclusion". Generated questions included one research proposal with rationale, research gap, the exact quoted sentence from the section, and its source section, plus four comprehension questions.
- **T0021:** With no `AI_*` limits configured, the automatic question request failed closed with 503 `AI_USAGE_UNAVAILABLE`, and no usage slot or provider call was recorded. With temporary limits (account 2/minute, 3/day; project 3/minute, 4/day), three concurrent guide requests on three sections returned two 200s and one 429 `AI_USAGE_LIMIT_REACHED` with `Retry-After: 9`. The counters showed exactly 2, so the rejected request made no provider call. The limits were then raised to local-only values (10/200/30/1000). Production values still need the owner's quota review.
- **T0024:** Reloading the page kept the library, section (27 of 30), stage (CHECKPOINT), saved questions, and a 368-character unsubmitted draft, all without an AI call. Re-requesting an existing guide returned `reused: true` with the usage counter unchanged. An explicit regenerate request created guide version 2 and kept version 1 in history.
- **Defect found and fixed (`17c5111`):** after any server-recorded generation failure, the dashboard kept retrying the same request ID and could never generate that section again. It now keeps the ID only for in-progress, interrupted, or save-recovery cases. Verified in the browser: the stuck section generated on the next attempt.
- **Grading/T0020:** The first grading attempt hit a temporary Gemini error and showed the safe message with Retry. The retry graded 2/2 with concepts, and "Feedback and attempt saved" appeared. The database showed the new attempt owned by the signed-in Auth user (`owner_user_id`, `owner_id` null) and the 6 legacy rows unchanged. `/api/attempts` returned only that 1 attempt with `legacyCount` 0. `POST /api/attempts/claim` without a legacy cookie returned 409 `LEGACY_CAPABILITY_REQUIRED`.

Still pending: the owner-performed attempt deletion (T0023), second-account isolation (T0020/T0023/T0024), optional original-PDF upload/download (T0024), and the items owned by the T0019/T0021/T0022 owner (deploy, quotas and spending cap, SMTP).
- **T0023 single-attempt deletion:** The built-in browser pane silently dismisses `window.confirm` (a test call returned `false` after 2 ms), so its delete buttons cannot be exercised there. That is a test-environment limitation, not an app defect. The owner deleted the test attempt in their regular browser at the same local server. The database then showed 0 account-owned attempts and the 6 legacy rows unchanged. After a reload in the second browser (the built-in pane), `/api/attempts` returned 0 attempts and the saved paper remained. "Delete all" was not exercised.
