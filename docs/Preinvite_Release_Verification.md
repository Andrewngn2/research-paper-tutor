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
