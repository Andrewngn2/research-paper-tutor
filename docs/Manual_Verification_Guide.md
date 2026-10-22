# Manual Verification Guide

## T0019 — Deploy and Verify on Vercel

### Manual verification steps

1. In the intended Vercel account, inspect or import `Andrewngn2/research-paper-tutor`. Confirm root directory, Next.js framework, Node.js 24, npm 11, `npm ci`, `npm run build`, production branch `main`, Fluid Compute, and the effective duration limits for the three AI routes. Record the project and URL without revealing environment values.
2. Inspect each Vercel environment variable by name and scope as listed in `docs/Deployment.md`; confirm the public Auth values are for the matching Supabase project. Ensure Preview URLs require authorized Vercel access, and record whether the production landing page is public or protected. Confirm privileged values are absent from browser assets, responses, and function logs.
3. Inspect the existing Supabase project's migration history, RLS, grants, and fixed database-check function without rerunning an applied migration. Add the exact production `/auth/confirm` and recovery callback URLs and set the Site URL to the production origin. Exercise a fresh confirmation or sign-in on the deployed origin.
4. Confirm the reviewed `main` commit is present on `origin/main` and is the production deployment's source commit. Before pushing, prevent the historical Cloudflare Git watcher from deploying that push unintentionally. Do not use a preview or an older remote commit as production evidence.
5. At the copied production URL, check the documented access mode for `/`. Signed out, confirm `/dashboard` redirects to `/login`; direct learning API requests return `401 AUTH_REQUIRED` and are not cached. With a test account, select `fixtures/papers/sample-paper.pdf`; extract, guide, question, answer, grade, save, reload, and review results. In a separate browser profile, confirm the first profile's browser-scoped attempts are absent. Confirm the two development-only internal routes return 404.
6. In a controlled test, verify sanitized Gemini/Supabase failure responses, no secrets or paper content in logs, no browser console errors, and no timeout on a representative AI flow. Exercise Vercel Instant Rollback to a known-good previous production deployment, rerun smoke checks, then undo rollback to the reviewed version and check again. Record software behavior separately from generated-question and feedback quality.

### T0019 implementation verification record

- **Environment:** 2026-10-20–21 (America/Los_Angeles); isolated `codex/t0019-vercel-deployment` worktree from baseline `3c0ba5a`; local Node.js 24.21.0 and npm 11.19.0. The new Vercel project `andrew-does-stuff/research-paper-tutor` is connected to the expected GitHub repository. The first branch push built commit `f36a778` as the project's first Production deployment even though branch tracking is `main`; this is not a reviewed `main` release. Production URL: `https://research-paper-tutor.vercel.app`.
- **Local software checks:** `npm ci`, `npm run lint`, `npm run typecheck`, `npm test` (72 passed), `npm run build`, and `git diff --check` passed. `npm ci` reported nine high-severity audit findings in the locked dependency tree. `npm audit --omit=dev --audit-level=high` exited 1 with four high findings in the retained OpenNext → Wrangler → Miniflare → Sharp Cloudflare toolchain, reporting no fix available for the Sharp advisory. F008/F011 record prior tooling findings; remove the Cloudflare packages only after the Vercel path is verified. With no Auth environment configured, a local Next.js production server returned 200 for `/`, redirected `/dashboard` to `/login?next=%2Fdashboard&auth=unavailable` with 307, returned safe non-cacheable `503 AUTH_UNAVAILABLE` for `GET /api/attempts`, and returned 404 for both development-only internal routes. The local server was stopped. No real Vercel deployment or configured Gemini/Supabase end-to-end test has been observed.
- **Initial service-backed checks:** Vercel reports deployment `3LmmPPrknm9maz8vm5znSqdu8xp3` Ready on Node.js 24.x. Vercel Authentication was changed to **All Deployments**; an unauthenticated HEAD request to the production URL returned 302 to Vercel sign-in. Through an authenticated Vercel browser session, `/` rendered the landing page and signed-out `/dashboard` redirected to `/login?next=%2Fdashboard`. Production listed the required Supabase variable names, but their values/matching were not inspected; `GEMINI_API_KEY` was absent at this initial check and was added later. The historical Cloudflare project watches remote `main`; do not push this worktree's `main` as a preparation step.
- **Later 2026-10-21 Vercel checks:** After the owner added `GEMINI_API_KEY` as a Production Secret, Vercel rebuilt source commit `f36a778` as Production deployment `5q2DqAT29YHhwuxbvfn1bnFWpQBo` (Ready). A separate Preview build `5Qny2kC4RmUD9jw6witjXdRhuTTV` was Ready; an unauthenticated request to its generated URL redirected to Vercel sign-in. Preview has no Supabase/Gemini variables, so a signed-in learning flow was not attempted there. Vercel Instant Rollback switched the restricted production domain to initial deployment `3LmmPPrknm9maz8vm5znSqdu8xp3`; `/` rendered and signed-out `/dashboard` redirected to login. Undo Rollback restored `5q2DqAT29YHhwuxbvfn1bnFWpQBo` as Current; the same smoke checks passed and an unauthenticated request still redirected to Vercel sign-in. This exercises alias/configuration rollback between builds of the same code, not recovery from a code regression. The full service-backed learning flow, Supabase checks, direct production API/404 checks, log review, and synchronization of reviewed `main` remain pending.
- **Live sample-paper flow and logs:** In the protected Production deployment, the signed-in dashboard accepted `fixtures/papers/sample-paper.pdf` (950.7 KB) and extracted seven sections. Guide generation failed for both Front matter and Abstract with the safe user-facing retry error; Vercel recorded two `POST /api/guides` responses with status 502 at 2026-10-21 20:00:44 and 20:01:03 UTC. The selected request detail showed a server-side outbound `generateContent` call to `gemini-3.1-flash-lite`, so the deployed function reached Gemini, but Vercel displayed no provider response status or error message. Questions correctly remained locked behind the guide stage. This is a release blocker: guide, questions, grade, save, and reload are not verified. No unrelated paper was extracted or sent to Gemini.
- **Provider root cause and focused handling:** A further approved sample-paper guide attempt still returned 502. A local plain-text `generateContent` probe with the same owner-provided key and configured model returned HTTP 402 `RESOURCE_EXHAUSTED`, with a provider message that Prepay credits are depleted. The probe did not send paper text or print the key. Google documents that a depleted Prepay balance stops requests until credits are added or the project billing mode changes. T0019 now maps this response to a safe `503 GEMINI_BILLING_REQUIRED` message instead of suggesting a retry. On the focused change, lint, typecheck, all 73 tests, build, and `git diff --check` passed. The mapping has not yet been observed on the protected production deployment, and the full learning flow is still blocked until the account state is restored and retested.
- **Supabase Auth configuration:** The existing `Exposure` project is the production project's Supabase host. Its Site URL was the older `research-paper-tutor-andrew-does-stuff.vercel.app` origin and its allowlist lacked the current production callback. With owner approval, set Site URL to `https://research-paper-tutor.vercel.app/` and added exact `https://research-paper-tutor.vercel.app/auth/confirm` and `https://research-paper-tutor.vercel.app/auth/confirm?flow=recovery`; the dashboard confirmed the update and showed eight redirect entries. Existing older redirects were retained. A fresh confirmation/recovery email and callback remain untested; custom SMTP is not configured.
- **Read-only production database inspection:** SQL Editor metadata queries on the existing Supabase production project showed `public.question_attempts` has RLS enabled and zero policies; `anon` and `authenticated` lack SELECT, while `service_role` has table write privileges and EXECUTE on `public.verify_database_access()`. `anon` cannot execute that function. The table has five pre-existing rows and only the browser-scoped `owner_id` column; T0020's `owner_user_id` migration is not applied. No attempt content was exported or changed. The Data API marks the table as exposed, so grants and RLS remain essential.
- **AI educational quality:** Not reassessed by T0019's local build; inspect actual guide, question, rubric, and feedback quality during the later live flow.

## T0023 — Paper Data Disclosure and Deletion

### Manual verification steps

1. Apply T0020's account-ownership migration first in a non-production Supabase project. Apply `supabase/migrations/202610210001_attempt_retention_and_deletion.sql`; verify `service_role` has DELETE, `anon` and `authenticated` have no attempt-table grants, RLS stays on, and the named daily Cron job exists. Insert an old test row and run the retention DELETE in the test project, then inspect the Cron job history after a scheduled run. Do not run a destructive retention test against real users' attempts.
2. Open a fresh signed-in dashboard with a public sample PDF. Before clicking **Prepare reading guide** or **Generate questions**, confirm the paper-selection disclosure and `/data-handling` notice are visible and readable at desktop and mobile widths. Inspect browser network requests: extraction stays local; guide and question requests contain selected section text; grading also contains the answer and rubric. Check a saved test row contains the question, answer, grade, paper filename/ID, section reference, owner ID, and timestamp, without a full PDF or full extracted paper text. Reload and confirm the selected file and unfinished work disappear.
3. With account A in two profiles, save at least two attempts for the same public sample paper. Delete one from profile A after the confirmation, reload both profiles, and confirm only that row is gone. Delete all remaining account A attempts and confirm the count and summary clear on both devices after reload. Sign into account B, save an attempt, and confirm A cannot enumerate or delete B's row by calling either DELETE route directly. Direct unauthenticated DELETE returns 401; missing or foreign `Origin` returns 403; malformed/non-owned IDs return 404. Simulate a database DELETE failure in the test project and confirm retryable feedback and unchanged rows; restore access and retry.
4. Check the chosen Gemini API project's actual plan before invitations. Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms) say unpaid content may be used for product improvement and human review, while paid-service treatment differs. Until the tier is verified, accept only public, published papers and answers without confidential or personal information. Verify the invitation email is a working support reply path. Do not claim that local deletion erases Google-processed content or database backups.
5. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`. Record software correctness and AI educational-quality observations separately; deletion checks do not establish AI quality.

### T0023 implementation verification record

- **Date/environment:** 2026-10-21 (America/Los_Angeles); isolated `codex/t0023-paper-data-controls` worktree stacked on T0020 commit `bc81bbc`.
- **Local checks:** Lint, typecheck, tests, production build, and diff check passed after implementation. A mock-backed HTTP test exercised signed-out, invalid-ID, cross-origin, cross-account, database-failure/retry, individual-delete, and delete-all routes. The mock test used a disposable local backend and does not prove Supabase grants, Cron execution, or cross-device persistence.
- **Provider review:** Google's [current terms](https://ai.google.dev/gemini-api/terms) and [pricing description](https://ai.google.dev/gemini-api/docs/pricing) were reviewed. The actual API project's paid/unpaid tier is not yet verified, so pilot copy limits papers to public, published material.
- **Pending service and human checks:** Apply both migrations to a non-production project; inspect grants, RLS, Cron and saved rows; run the two-account/two-profile deletion and browser network checks; verify support reply and the Gemini project tier. No new AI educational-quality judgment was made.

## T0020 — Account-Owned Saved Attempts

### Manual verification steps

1. In a non-production Supabase project with T0011/T0012 already applied, apply `supabase/migrations/202610200001_account_owned_attempts.sql` once. Before and after, compare total attempt count and a sample of existing legacy rows; the original question, answer, grade, paper, section, and timestamp must stay the same. Confirm `owner_user_id` references `auth.users(id)`, the owner/time index exists, and exactly one owner field is set for each row. Confirm RLS remains enabled, `service_role` has SELECT/INSERT/UPDATE, and `PUBLIC`, `anon`, and `authenticated` have no table privileges.
2. With account A in profile A, complete an attempt and reload. Sign into A in a fresh profile B, select/extract the same sample paper, and confirm the saved attempt appears. Sign out of profile B and sign in as account B; confirm A's attempt is absent. Direct unauthenticated calls to GET/POST `/api/attempts` and POST `/api/attempts/claim` must return `401`; an authenticated caller must not be able to supply another user's ID or see that user's rows. Send direct Supabase Data API requests using anon and authenticated keys and confirm the table is inaccessible. Never record credentials or tokens.
3. In a profile with an older `attempt_owner` cookie and unclaimed rows, sign in as A. Confirm the dashboard shows a count and warns that the cookie proves browser-profile access, not the original saver. Do not click the claim button yet: reload and verify the rows are still unclaimed. Click **Claim older attempts for my account**, verify they appear after selecting/extracting the matching paper, and retry POST `/api/attempts/claim` from the dashboard origin; the retry must report zero newly claimed rows. Check those rows are visible to A in profile B and hidden from B in either profile. Confirm question, answer, grade, paper, section, and timestamp remain unchanged.
4. Clear the legacy cookie in a test profile before claiming, then call the claim endpoint from the dashboard origin while signed in. Expect `409 LEGACY_CAPABILITY_REQUIRED` and no ownership change. Send a signed-in claim request with a missing or foreign `Origin` header; expect `403 CLAIM_ORIGIN_REQUIRED` and no ownership change. Restore the cookie only if it was retained safely in that controlled test setup. Try a different valid cookie and confirm it cannot claim the first profile's rows. A shared browser profile can let another signed-in account claim its unclaimed legacy rows; verify that disclosed risk without using real user data. Once one account has claimed a row, another account must be unable to claim it with the same cookie.
5. Simulate a controlled database failure in the test project by temporarily revoking UPDATE from `service_role`, then try a legacy claim. Expect a safe retryable error and unchanged ownership. Restore the grant, retry, and confirm the claim succeeds. Repeat GET/POST failure tests by temporarily revoking/restoring SELECT/INSERT respectively. Inspect the browser console and network response for secrets or raw database errors. Record software correctness separately from AI educational quality.
6. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`. Record service-backed observations rather than treating a local build as proof of account isolation or database grants.

### T0020 implementation verification record

- **Date/environment:** 2026-10-20 (America/Los_Angeles); isolated `codex/t0020-account-owned-attempts` worktree. Live Supabase migration and two-account checks are pending.
- **Implementation checks:** `npm ci` completed; `npm run lint`, `npm run typecheck`, `npm test` (74 passed), `npm run build`, and `git diff --check` passed before review. A local production server with Auth variables unset returned `503 AUTH_UNAVAILABLE` and `Cache-Control: private, no-store` for both `GET /api/attempts` and `POST /api/attempts/claim`. This confirms fail-closed routing with missing Auth configuration only; it does not verify database access or account isolation. An additional security review added an exact-origin check to the claim POST because same-site sibling subdomains can send Strict cookies; verification of that change is recorded below.
- **Database boundary review:** The migration preserves existing rows, adds `owner_user_id uuid` referencing `auth.users(id)`, requires exactly one of the legacy and account owner fields, and indexes account owner plus creation time. RLS stays enabled and the migration revokes table privileges from `PUBLIC`, `anon`, and `authenticated`; the server's privileged client applies a verified-user filter on account reads and a verified-user ID on inserts/claims. The claim update also filters by the legacy cookie hash and unclaimed state. These are source reviews, not live database assertions.
- **Pending service and human checks:** Apply the migration in a non-production project, inspect grants/RLS and direct Data API behavior, run two-account/two-profile save/load/claim/isolation checks, compare data before/after a claim, and test controlled database failures and responsive UI. This worktree has no live Supabase credentials or CLI, `psql`, or Docker, so the skill's local imperative-migration workflow and test query could not run; the migration was authored as SQL for later review/application. AI educational quality was not reassessed for this ownership ticket.
- **2026-10-21 independent review:** `npm run lint`, `npm run typecheck`, `npm test` (75 passed after the origin test), `npm run build`, and `git diff --check` passed. A local production build with a simulated Supabase Auth/Data API passed HTTP checks for signed-out denial, account-filtered reads, account-owned save, same-account retrieval without the legacy cookie, a different account's isolation, explicit claim, claim replay returning zero, missing capability returning 409, and missing/foreign Origin returning 403. The simulated API recorded owner-filtered GET/PATCH requests and a verified-user insert. This checks application routing and query construction, not real Supabase RLS, grants, transaction behavior, or cross-device browser behavior. A non-production Supabase migration and two-account manual checks remain required before acceptance or merge.
- **2026-10-21 protected Vercel preview:** Pushed reviewed commit `2995a33` to its ticket branch. Vercel built Preview deployment `6PPKTWRyj7mYwDZykJqD2R5X8vGG` successfully on Node.js 24.x. An unauthenticated HEAD request to its generated URL redirected to Vercel sign-in (302); in a signed-in Vercel browser session the landing page rendered, and `/dashboard` redirected to `/login?next=%2Fdashboard&auth=unavailable` because Preview has no Supabase Auth variables. This is host/build and fail-closed evidence only. The live migration, account ownership, claim, and Data API checks remain pending.
- **2026-10-21 read-only production baseline:** In the existing `Exposure` Supabase project, SQL Editor metadata queries showed `public.question_attempts` RLS enabled, zero policies, no `anon` or `authenticated` SELECT privileges, and intended `service_role` table privileges. The `owner_user_id` column is absent and five existing rows remain under the legacy `owner_id` model. The table is exposed via the Data API, so these controls matter. No migration or attempt-row write was performed on Production. A non-production database and two test accounts are still needed for live T0020 acceptance.

## T0021 — AI usage controls (implementation branch; live acceptance pending)

- **Date/environment:** 2026-10-21; `codex/t0021-ai-usage-controls`, Node 24.21.0/npm 11.19.0. The implementation starts from local `main` at `3c0ba5a` and has not been merged.
- **Automated software checks:** `npm run lint`, `npm run typecheck`, `npm test` (75 passing), `npm run build`, and `git diff --check` passed. An initial test run failed because Node's strip-only TypeScript runner does not support parameter properties; that syntax was removed and the suite passed. An initial production build failed because a temporary symlinked `node_modules` pointed outside Turbopack's filesystem root; replacing it with `npm ci --ignore-scripts --no-audit --no-fund` made the build pass. No dependencies were added.
- **Implemented behavior:** Each outbound guide, question, and grading call requests an atomic shared reservation for the verified account, including retries. Configured per-account and project minute/day limits return a safe 429 with `Retry-After`; missing limits, pause mode, or counter failure returns a safe 503. Focused tests verify fail-closed parsing and that a rejected reservation does not invoke the provider. The migration uses `service_role`-only RPC/table grants and RLS; it has not been applied or exercised against a database.
- **Live observation affecting acceptance:** The protected T0019 production app sent two Front matter/Abstract guide requests that returned HTTP 502. Vercel logs showed outbound Gemini `generateContent` calls, so the key is present, but the upstream failure is not yet identified. This T0021 branch was not deployed there, and normal sample-paper use under T0021 cannot be claimed.
- **Pending service checks:** Record the actual Gemini project RPM, TPM, RPD, tier, and spend cap; set values below those quotas; apply the migration to a disposable non-production Supabase project; run multi-instance/two-account concurrent 429, reset, RLS/Data API, provider-bypass, retry, and database-outage tests in `docs/AI_Usage_Controls.md`. Configure and inspect Vercel alerts. Restore reviewed production values and complete a sample-paper section after the guide 502 is resolved. Software correctness of the pure policy is established; live distributed enforcement and AI educational quality are not.

## T0022 — Production Signup and Recovery Email

The account-side setup and exact live acceptance sequence are in [T0022_Production_Auth_Email.md](T0022_Production_Auth_Email.md). As of 2026-10-21, the production Vercel origin is known and protected, and source review confirms signup supplies `/auth/confirm` while recovery supplies `/auth/confirm?flow=recovery`. Existing T0018 verification records a successful same-browser recovery on local development and a failed cross-browser attempt. In the live Supabase dashboard, the release coordinator observed that **Authentication → Emails** still uses the default SMTP service and explicitly requires custom SMTP before its email templates can be edited. The Site URL initially showed the older `https://research-paper-tutor-andrew-does-stuff.vercel.app/` origin. The release coordinator then saved `https://research-paper-tutor.vercel.app/` as Site URL and added the exact production `/auth/confirm` and `/auth/confirm?flow=recovery` redirects; the dashboard reported both changes successful and showed eight redirect URLs total. The older entries still need review. The production-capable sender, sending-domain DNS, templates, actual rate limits, external mailbox delivery, and production confirmation/recovery remain **unverified or incomplete**. Do not treat this documentation as acceptance or invite external users based on it. Software correctness has not changed; AI educational quality is outside this ticket.

## T0018 — Require Supabase Login for the Learning Service

### Manual verification steps

1. In a non-production Supabase project, configure email/password Auth, the publishable URL/key at build time, confirmation callback allowlists, and the server-only database key as described in `README.md`. Use a test account; do not record credentials or tokens.
2. Signed out, open `/` and `/login`, then navigate directly to `/dashboard`. Confirm the dashboard redirects to login and the screen says login is required, with no **Continue without an account** link. Sign up and complete email confirmation if enabled; sign in and confirm the requested dashboard opens. Reload and confirm access remains; sign out and confirm the dashboard becomes inaccessible.
3. Signed out, call `GET` and `POST /api/attempts`, `POST /api/guides`, `POST /api/questions`, and `POST /api/grade` directly with valid and malformed payloads. Expect `401 AUTH_REQUIRED`, `Cache-Control: private, no-store`, and no request validation, Gemini, or database operation. In development, also call both `/api/internal/*` checks and expect `401`; in production expect `404`.
4. Repeat a representative guide, question, grade, and attempt save/load request after sign-in. Test an invalid or expired session and sign-out in another tab; protected requests should be denied and the dashboard should return to login. For a controlled Auth outage, verify a safe service-unavailable response and retry after recovery. With missing public Auth configuration, confirm the learning routes fail closed and `/login` explains the setup problem.
5. In two separate browser profiles signed into the same account, save an attempt in profile A and confirm profile B cannot retrieve it. Confirm A still can. This checks that authentication does not replace the browser-profile attempt ownership rule.
6. Check login/dashboard layout at desktop and 375px, keyboard focus and labels, console errors, redirect destination validation, and no credential or token disclosure. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run build:cloudflare`, and `git diff --check`. Record software behavior separately from AI educational quality.

After the user's 2026-10-10 scope extension, also use **Forgot your password?** on `/login`. Request a recovery email for a confirmed account, follow the link once in the same browser and device, enter and confirm a new password, and verify the dashboard opens. Sign out and log in with the new password. Check an invalid or reused recovery link, mismatched new passwords, and a recovery request for an unknown email; the UI must not reveal whether the address has an account.

### T0018 implementation verification record

- **Date/environment:** 2026-10-10 (America/Los_Angeles); `codex/t0018-require-auth` from T0017 commit `bf0e9b3`; Node.js 24.21.0 and npm 11.19.0. No real Supabase Auth configuration or test account was available in this worktree.
- **Automated checks:** `npm run lint`, `npm run typecheck`, `npm test` (71 passed), `npm run build`, `XDG_CONFIG_HOME=/tmp/t0018-cloudflare-config npm run build:cloudflare`, and `git diff --check` passed. The first `npm ci` was blocked by the sandbox's npm cache permissions; an authorized retry completed. The OpenNext build reports that its Node.js middleware support is experimental.
- **Local HTTP checks:** With no public Auth settings, Next.js production served `/` and `/login` (200), redirected `/dashboard` to `/login?next=%2Fdashboard&auth=unavailable` (307), and returned safe non-cacheable `503 AUTH_UNAVAILABLE` before malformed request bodies were parsed on the learning endpoints. Production internal check routes remained 404. With dummy public settings in development, direct signed-out dashboard access redirected to login; both methods of `/api/attempts`, all three AI endpoints, and both development-only checks returned non-cacheable `401 AUTH_REQUIRED` before malformed-body validation or provider/database work. No real project key was used in these checks.
- **Cloudflare preview:** The local Worker preview served `/` (200), redirected signed-out `/dashboard` to login (307), returned non-cacheable `503 AUTH_UNAVAILABLE` from `/api/attempts` and `/api/grade` with missing Auth settings, and completed without a runtime auth error on those requests. The preview was stopped after the checks. Live deployed Worker behavior remains unverified.
- **Browser observations:** In the in-app browser, direct `/dashboard` navigation opened `/login?next=%2Fdashboard`. The login screen showed labeled email/password fields and the browser-profile progress limitation, without a continue-anonymously link. At 375px, document width equaled viewport width (375px); the desktop and narrow screenshots showed no layout overflow. No browser console warnings or errors were observed.
- **Pending human/service checks:** Configure a real non-production Supabase project and complete sign-up, email confirmation, sign-in, session reload/refresh, sign-out, revoked/expired session, controlled Auth outage, authorized guide/question/grade/attempt flow, and two-profile isolation. AI educational quality was not reassessed for this access-control ticket.
- **Live Auth setup follow-up:** In the existing Supabase project, the local worktree received the public project URL and publishable key in ignored `.env.local`. The localhost login and sign-up controls became enabled; the public Auth settings returned HTTP 200 with email signup enabled. The user received a confirmation email. Supabase redirected an attempted confirmation with `otp_expired`, while its user record showed the account was confirmed. Password login returned `invalid_credentials` twice. Exact `http://localhost:3001/auth/confirm` and `http://localhost:3001/auth/confirm?flow=recovery` redirects were added in the project's URL Configuration. The default confirmation template uses a one-time `ConfirmationURL`, and the dashboard currently requires custom SMTP to edit that template. The user authorized a focused password-reset flow; its later successful check is recorded below. No account password or one-time token was shared with the agent.
- **Recovery log observations:** Supabase Auth recorded one successful `/recover` request and `mail.send` for the recovery email at 2026-10-11 06:52:28 UTC. The first link verification succeeded, but the subsequent PKCE exchange returned `bad_code_verifier`; a second verification returned `One-time token not found`. Later `/recover` requests returned HTTP 429, first for the short per-address delay and then for the project's email send limit. The user reported no new reset email after those rate-limited requests. The later same-browser retry succeeded, as recorded below.
- **Recovery implementation checks:** The reset request form and invalid-link redirect rendered in the local browser; no completed recovery session was available for a live password update. After the scope extension, `npm run lint`, `npm run typecheck`, `npm test` (72 passed), `npm run build`, and `git diff --check` passed. `XDG_CONFIG_HOME=/private/tmp/t0018-cloudflare-config npm run build:cloudflare` also passed before the final wording edit; the edit changes only on-screen text and documentation. The OpenNext Node middleware warning remains non-failing.
- **2026-10-12 recovery retry:** One fresh recovery request from the in-app Browser displayed the generic inbox confirmation. The user opened its link in their regular browser and the app returned to the invalid-link screen; the in-app request tab remained on its original page. This separate-browser PKCE flow explains the failed exchange. The invalid-link message now gives the browser/device instruction without claiming the link expired. The user then requested a new link in their regular browser, opened it there, updated the password, and reached the dashboard. They signed out, logged in with the new password, and reached the dashboard again. The dev server recorded a successful recovery callback and dashboard responses. Auth worked, while `/api/attempts` returned 503 because this worktree's ignored `.env.local` still lacks `SUPABASE_SECRET_KEY`; `GEMINI_API_KEY` is also unset, so the complete learning flow remains unverified.
- **Acceptance review:** ACCEPT WITH FOLLOW-UP on 2026-10-12 (America/Los_Angeles). Reviewed the T0018 diff and protected-route ordering against the ticket. On the final code, `npm run lint`, `npm run typecheck`, `npm test` (72 passed), `npm run build`, `XDG_CONFIG_HOME=/private/tmp/t0018-accept-cloudflare npm run build:cloudflare`, and `git diff --check` passed. Supabase's current SSR guidance supports cookie-backed clients and `getUser()` for a fresh server-confirmed user record; the Proxy refreshes cookies, and protected routes independently call `getUser()`. Live recovery, sign-out, and password sign-in passed. The missing local server-only keys prevented the signed-in saved-attempt and AI flow checks; session refresh/revocation, controlled outage, and two-profile isolation also remain unverified. No AI educational-quality judgment was made for this access-control review. T0018 was merged to local `main` at `83d6916`.

## T0017 — Email and Password Login and Sign-Up

### Manual verification steps

1. Configure the existing Supabase project's email/password provider, the public URL and publishable key, exact local and production `/auth/confirm` redirect URLs, and the confirmation template described in `README.md`. Use a test email account; do not put credentials or confirmation tokens in documentation or screenshots.
2. Open `/` and use **Log in**. On `/login`, check the email/password labels, keyboard focus, the **Sign up with email** option and return to **Log in**, and **Continue without an account**. At desktop and 375px widths, confirm the page fits without horizontal overflow.
3. Sign up. With email confirmation enabled, confirm the page says to check email without showing a signed-in state; follow the email link and confirm `/dashboard` opens with a signed-in identity. With confirmation disabled, confirm immediate sign-in reaches `/dashboard`. Reload, return to `/`, and confirm the signed-in state remains. Sign out and confirm the UI returns to **Log in**. Confirm another active browser session is not signed out by this local sign-out.
4. Try malformed email, missing fields, wrong password, unconfirmed email, an invalid/expired confirmation link, and a controlled auth outage. Confirm safe, recoverable messages without passwords, tokens, keys, or raw provider errors in UI, URL, browser console, or network responses. Remove the public settings in a separate local run and confirm `/login` shows a clear configuration message while anonymous `/dashboard` remains usable.
5. In browser profile A, save and reload a graded attempt. Sign in and out and confirm it still loads. Open profile B, sign in to the same account, and confirm A's attempts do not appear. Confirm anonymous use works in both profiles. This verifies that T0017 does not convert browser-profile attempts into account data.
6. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run build:cloudflare`, and `git diff --check`. Record actual command results and browser observations. AI educational quality is unaffected and should be recorded separately if a provider-dependent learning flow is also exercised.

### T0017 verification record

- **Date/environment:** 2026-10-10 (America/Los_Angeles); `codex/t0017-email-password-auth`; Node.js 24.21.0, npm 11.19.0; local Next.js production server in the Codex in-app browser. No `.env.local` or public Supabase Auth variables were present.
- **Software checks:** `npm run lint`, `npm run typecheck`, `npm test` (70 passed), `npm run build`, `XDG_CONFIG_HOME=/tmp/t0017-cloudflare-config npm run build:cloudflare`, and `git diff --check` passed. The first Cloudflare build exited 0 but Wrangler could not write its default log under the sandbox; the repeated build with a temporary config directory completed without that error. `npm --cache=/tmp/t0017-npm-cache audit --omit=dev --json` reported three high findings in the existing Wrangler/Miniflare/Sharp chain; see F011 in `Known_Issues_And_Followups.md`.
- **Browser observations:** `/` exposed **Log in** and opened `/login`. The login and sign-up views switched correctly, with labeled fields, a visible missing-configuration message, and **Continue without an account** reaching `/dashboard`. The page had no horizontal overflow at 1280px and 375px; no browser console warnings or errors were observed. An invalid confirmation link returned to the same local host at `/login?confirmation=failed` and showed a safe message. The initial callback redirected from `127.0.0.1` to `localhost`; the local-host correction was verified in the browser and covered by focused tests.
- **Pending human checks:** Configure the existing Supabase project's public URL/publishable key, exact redirect allowlist, and confirmation email template. Then complete sign-up, confirmation-enabled and confirmation-disabled flows, wrong-password and outage recovery, session reload, sign-out, two-profile isolation, and account behavior beside saved attempts. These service-backed checks were not run or claimed to pass. No AI educational-quality assessment was needed for this auth-only ticket.
- **Acceptance:** The user accepted T0017 on 2026-10-10 (America/Los_Angeles), and the implementation was fast-forwarded to local `main` as `bf0e9b3`. The service-backed checks above remain follow-ups; acceptance does not record them as passed.

## T0016 — Original-PDF Learning Dashboard

### Manual verification steps

1. Open `/dashboard` at desktop and narrow widths. Select `fixtures/papers/sample-paper.pdf`. Confirm page 1 renders with the original title, publisher marks, and layout; move through pages that contain figures or tables and compare them with the source PDF. Confirm **Open original PDF** is available if inline rendering fails.
2. Extract the paper, choose Introduction, and prepare its guide. Confirm the original PDF remains beside the Guide view and its current page stays put when switching to Questions and back. Before questions are generated, confirm the Questions view explains the stage gate and cannot show an answer form prematurely.
3. With a working provider, start the checkpoint, enter an unfinished answer, switch views, and confirm the answer and PDF page remain. Navigate between questions, submit an answer, inspect feedback/save status, and advance through review and the next section. Confirm the existing flow stage gates and retries still work.
4. Check the filename, section/order, stage, question position, saved-answer count, normalized average score, concept lists, and attempt history. Replace the paper and confirm the PDF, guide, question, and draft state reset. Reload, reselect and extract the same paper, and confirm saved results return while local work resets. Try a second paper to confirm its results are isolated.
5. Check keyboard operation, visible focus, no page-level horizontal overflow, the browser console, and PDF rendering at desktop and 375px width. Exercise a malformed PDF, unavailable viewer, provider failure, and attempt load/save failure where a safe controlled path is available. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`. Record software behavior separately from AI educational quality.

### T0016 implementation verification record

- **Date/environment:** 2026-10-06 (America/Los_Angeles); `codex/t0016-original-pdf-learning-dashboard`, based on accepted but unmerged T0015; Node.js 24/npm 11; local Next.js development server in the Codex in-app browser.
- **Automated checks:** `npm test` passed 66 tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed. Existing npm `http-proxy` and Node module-type notices were non-failing. No dependencies were added.
- **PDF and layout observations:** The native embedded PDF frame was blank in this browser, so the implementation now renders original pages with the existing PDF.js package. The selected sample displayed page 1 with its title, publisher marks, and original layout; page navigation reached page 2 of 18 and showed its original two-column layout. The PDF remained at page 2 when Guide and Questions were switched. The separate original-PDF link was present; it was not opened in a different browser. At 375px width, the document width equaled the viewport width, the learning panel was 309px wide, and the canvas fit within the viewer. No browser console errors or warnings were observed.
- **Flow and persistence observations:** Extraction produced seven ordered sections. Selecting Introduction updated the section indicator to 3 of 7. In `PREVIEW`, the Questions view showed a stage-gate instruction and no answer form. A live guide request returned the safe, retryable provider-unavailable message while preserving `PREVIEW` and the selected PDF page. One previously saved attempt for the sample paper loaded into the existing summary and history; the dashboard displayed its saved count and normalized score without showing results before paper selection. Replacing the same PDF reset the viewer to page 1, cleared extraction/guide state, and created a new local PDF URL. Reload cleared the PDF and local state; reselecting and extracting the same sample restored its saved results.
- **Pending human checks:** Review pages with actual figures/tables against the original file; test the separate original-PDF link in a browser with native PDF support; complete guide, question, answer, grading, feedback, and section advancement when the provider is available; verify draft retention across view switches, a second paper's result isolation, keyboard/focus behavior, and controlled load/save/viewer failures. No new AI educational-quality judgment was made.

## T0015 — Separate Landing Page and Learning Dashboard

### Manual verification steps

1. Open `/` at desktop and narrow widths. Confirm the existing introduction, feature panels, and example questions remain. Confirm the live PDF selector, reading guide, question controls, and paper results are absent. Check the browser's network panel for any `/api/attempts` request from `/`.
2. Follow the header and hero start links and the final-section **Choose a paper** link to `/dashboard`. Open `/dashboard` directly as well. Confirm its heading, file selector, paper results area, skip link, and **Back to home** link, including at a narrow width.
3. Select `fixtures/papers/sample-paper.pdf` on `/dashboard`, extract it, select Introduction, and prepare a guide. When the provider is available, continue through reading, questions, answer grading, feedback, and paper results. Compare AI content with the source separately from software behavior.
4. Leave `/dashboard` through **Back to home** during unfinished work and return. Confirm the local PDF and learning state reset, the explanatory note is visible, and any previously saved attempts remain retrievable after reselecting and extracting the paper. Repeat after a reload.
5. Check keyboard navigation, focus visibility, browser console, and layout without horizontal overflow at desktop and narrow widths. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`.

### T0015 verification record

- **Date/environment:** 2026-10-06 (America/Los_Angeles); `codex/t0015-landing-dashboard-separation`; Node.js 24.21.0, npm 11.19.0; local production build in the Codex in-app browser at `http://127.0.0.1:3000`.
- **Automated checks:** `npm run lint` and `npm run typecheck` passed. `npm test` passed all 66 tests. `npm run build` passed after the narrow-screen navigation adjustment and prerendered both `/` and `/dashboard`. The existing npm `http-proxy` and Node module-type notices were non-failing. No packages were added.
- **Route and layout observations:** The landing DOM showed the introduction, feature panels, illustrative question carousel, and dashboard links, with zero file inputs and no paper-results heading. Its header, hero, and final-section start links each opened `/dashboard`; the dashboard home link returned to `/`. The dashboard showed the existing paper selector/results component, a page heading, a skip link, and home navigation. The home link was initially hidden at narrow width by an existing landing header rule; a dashboard-only CSS exception fixed it, and the link was visible after rebuilding. At 1280×900 and 375×812, the dashboard fit the viewport without horizontal overflow; the landing also had no horizontal overflow at 375×812. No browser console warnings or errors were recorded in the inspected tab.
- **Paper and persistence observations:** The committed sample PDF was selected on `/dashboard`, extracted successfully into seven ordered sections, and displayed the guide action. An existing saved attempt for that paper appeared in the per-paper results area. After reloading, the file selection reset as described; reselecting and extracting the sample showed the existing saved result again. Navigating home and back also reset local paper state. No new attempt was written during this verification.
- **Provider observation:** A live Introduction guide request returned the app's safe, retryable “Gemini is temporarily unavailable” message and remained in `PREVIEW`. Question generation, grading, and end-to-end AI learning behavior were not observed in this run. AI educational quality was not assessed; those steps await provider availability.
- **Pending human checks:** Complete the guide-through-feedback path with a working provider, confirm full keyboard/focus behavior, and inspect the network panel to verify `/` makes no `/api/attempts` request. Source review confirms the landing page no longer mounts the component that requests attempts, but no runtime network trace was captured. Record these results before final acceptance if required.

## T0014 — MVP deployment

### Deployment and pilot checks

Follow [Deployment.md](Deployment.md) to configure the existing Cloudflare Worker and protect its `workers.dev` hostname with Cloudflare Access before enabling or sharing the URL. Use the already configured Supabase project; verify the accepted migrations and grants without rerunning the non-idempotent table migration. Add the Gemini and Supabase settings in the Worker’s server-side Variables & Secrets area.

1. In Workers Builds, confirm the connected repository, `main` branch, repository root, build command `npm run build:cloudflare`, and deploy command `npm run deploy:cloudflare`. Confirm the dashboard deployment history changes from manual deploys to successful source builds after the reviewed branch is merged.
2. Confirm the unauthenticated Worker URL is gated by Access, then sign in as an allowed pilot identity and open the landing page.
3. Complete a sample-paper flow: browser extraction, section guide, question generation, answer grading, attempt save, paper results, reload, and saved-attempt retrieval.
4. Use a separate browser profile and confirm it cannot read the first profile’s attempt. Confirm a second paper’s results remain isolated.
5. Confirm production `/api/internal/database-check` (GET) and `/api/internal/gemini-check` (POST) return 404. Exercise missing/invalid service configuration in a controlled way, then restore it; user-visible failures must be sanitized.
6. Follow the rollback section in `docs/Deployment.md`, verify the previous Worker version is serving, and repeat the home/API smoke checks.
7. Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run build:cloudflare`, and `git diff --check`.

### T0014 software verification record

- **Configuration:** Configured OpenNext for the existing Next.js 16 App Router and `research-paper-tutor` Worker. `wrangler.jsonc` preserves the existing `ASSETS`, `IMAGES`, and `WORKER_SELF_REFERENCE` bindings. The Worker uses Node.js compatibility APIs. No application secrets are included in source.
- **Builds and checks:** `npm run typecheck`, `npm run lint`, `npm test` (66 passed), `npm run build`, and `npm run build:cloudflare` passed. `XDG_CONFIG_HOME=/tmp/t0014-cloudflare-config npx --no-install wrangler deploy --dry-run` passed and reported 1,757.89 KiB compressed upload size, with the expected three bindings; no deployment occurred. `npm --cache=/tmp/t0014-npm-cache audit --omit=dev` found zero vulnerabilities. Full dependency installation still reports five high findings in the existing development dependency chain recorded under F008 in `Known_Issues_And_Followups.md`.
- **Local Worker preview:** The first Cloudflare adapter preview exposed a global-scope timer call from GSAP registration; registration is now browser-only. On the final OpenNext preview, `GET /` returned 200, `GET /api/attempts` returned 200, and `POST /api/internal/gemini-check` plus `GET /api/internal/database-check` each returned 404. The attempt response body was discarded; no attempt content or secret values were inspected or printed. The preview was stopped manually after these checks.
- **User-reported setup:** After merge, the user confirmed Workers Builds, server-side secrets, and Cloudflare Access are configured. In the existing Supabase project, the user reported `rowsecurity = true` for `public.question_attempts`, `true` for `service_role`'s execute privilege on `verify_database_access()`, and table grants only to `postgres` and `service_role` (no `PUBLIC`, `anon`, or `authenticated`). `service_role` showed all table privilege types; this is the project's server-side privileged role. These dashboard/database observations are user-reported, not independently observed here. The RPC and table were also confirmed reachable/existing from the local configured app, without reading attempt rows.
- **Pending human steps:** Verify the first Cloudflare deployment and copied production URL. Complete live pilot steps 1–6 above, including Access login, data-backed save/reload, separate-profile isolation, AI requests, sanitized misconfiguration behavior, development-only route checks, and an exercised rollback. Production behavior and rollback have not been verified.
- **Runtime limitation:** The build uses Node.js 24/npm 11, while deployed requests run on Cloudflare Workers (workerd) with Node API compatibility, not a literal Node.js 24 server runtime. The current code paths pass local Worker smoke checks for the home page and internal route guards; the live server/database/AI flow remains pending.

- **Acceptance:** The user accepted T0014 on 2026-10-06 after merge. Acceptance does not imply the production smoke checks above have been completed.

## Keep each ticket check small

Use the selected ticket's checklist in `Tickets.md`, the standard sample paper once T0003 adds it, and a few explicit failure cases. Record what was actually observed. Instructions alone are not evidence that a check passed.

For each implementation report, record:

| Field | Record |
| --- | --- |
| Ticket and branch | Ticket ID and tested branch/commit |
| Environment | Runtime, browser, and relevant local configuration; no secrets |
| Input | Standard fixture or exact alternative used |
| Steps and expected results | Short reproducible checklist |
| Observed results | Pass, fail, or not run for each check |
| Software checks | Commands and actual exit/results |
| AI quality | Separate findings for AI tickets |
| Pending review | Human checks, external services, or blockers still required |

The implementation handoff permits adding ticket-specific instructions and observations here. Do not turn an untested step into a passing result. Checks requiring a live provider or database remain unverified until run with configured access.

## Application commands

The T0001 branch documents installation, development server, lint, type checking, and build commands in `README.md`. These commands become part of the accepted baseline only after review and merge.

Once defined, run the documented equivalents of `npm run lint`, `npm run typecheck`, and `npm run build`. Run `npm test` or the documented test command only when a meaningful test suite exists. Report a missing suite as unavailable, not passing. Use the committed lockfile for subsequent installs. Do not add tooling or dependencies solely to manufacture a verification result.

## T0001 — Project Skeleton

After T0001 is implemented:

1. Follow the documented runtime and installation instructions from a clean checkout.
2. Start the documented development server; confirm it starts successfully.
3. Open its reported local URL.
4. Confirm the product name, short description, and future-upload placeholder are visible and readable.
5. Check a narrow viewport and a desktop viewport for obvious overflow or unreadable content.
6. Inspect the browser console for application errors.
7. Run the documented lint, type-check, and production build commands; record results.
8. Review the diff and dependencies for future-ticket functionality.

Current result: **Passed on the T0001 implementation branch; awaiting acceptance review.**

### T0001 verification record

- **Date:** 2026-10-02 (America/Los_Angeles).
- **Branch:** `codex/t0001-project-skeleton`, based on planning commit `713c967`.
- **Environment:** macOS, Node.js 24.21.0, npm 11.19.0, Codex in-app browser; no API keys or environment configuration.
- **Installation:** Initial runtime/dev dependency installs and a subsequent `npm ci` completed successfully. The lockfile pins the installed tree.
- **Lint:** `npm run lint` passed with zero warnings after replacing the home anchor with Next.js `Link` to satisfy the lint rule. The initial lint run caught that issue.
- **Types:** `npm run typecheck` passed, including route type generation and `tsc --noEmit`.
- **Build:** `npm run build` passed and prerendered the landing page. Rebuilt successfully after the `Link` correction.
- **Dev server:** `npm run dev -- --hostname 127.0.0.1` started successfully at `http://127.0.0.1:3000`. The first sandboxed attempt was denied localhost binding; the authorized retry succeeded.
- **Browser checks:** The product name, description, coming-soon label, and upload placeholder rendered. At 1280×900 and 375×812, visual inspection found readable layout and no horizontal overflow; document width matched viewport width. The upload button was disabled and there was no file input. The browser reported no warning/error console entries during inspection.
- **Scope inspection:** Runtime dependencies are only Next.js, React, and React DOM. Application source contains only the root layout, static landing page, and CSS. No file selection, AI, parser, storage, grading, authentication, or future learning functionality was added.
- **Repository rules:** Initial dev startup auto-appended Next.js agent guidance to `AGENTS.md`. Added the supported `agentRules: false` setting in `next.config.ts` and removed that generated block to preserve the maintained repository constitution. The config is included in strict TypeScript checking. Final lint/types/build passed again; restarting the server and reloading the page succeeded with no console warnings/errors and no changes to `AGENTS.md`.
- **Automated tests:** No suite or test script; not run. The ticket excludes artificial markup-mirroring tests for this static shell.
- **Audit:** Production-only audit reported zero vulnerabilities. The full audit reported five high-severity findings in the development lint chain, originating in `braces` and propagated through `micromatch`, `fast-glob`, the Next.js ESLint plugin, and its config. See F008. This result is separate from passing lint/types/build.
- **Installation notices:** npm reported its environment's unknown `http-proxy` config, ESLint 9 deprecation, and an unapproved `unrs-resolver` postinstall. No global settings or script approval policy was changed; lint, type checks, and build still passed.
- **Pending:** Planning acceptance review and authorized merge; no application checklist step remains unrun. No production-server browser session was tested; the production build was verified.

### T0001 completion report

1. **Summary:** Implemented a minimal Next.js App Router shell with a responsive landing page, product name/description, and a disabled future-upload placeholder. Added strict TypeScript, linting, reproducible dependency installation, and development/production commands. Ticket status is `VERIFY`; the implementation is not merged.
2. **Files Changed:** Created `.gitignore`, `.nvmrc`, `package.json`, `package-lock.json`, `tsconfig.json`, `eslint.config.mjs`, `next.config.ts`, `src/app/layout.tsx`, `src/app/page.tsx`, and `src/app/globals.css`. Modified `README.md`, `docs/Tickets.md`, `docs/Manual_Verification_Guide.md`, and `docs/Known_Issues_And_Followups.md`. No files deleted. Generated `.next/`, `next-env.d.ts`, TypeScript build metadata, `node_modules/`, and the existing `.DS_Store` are ignored. The preexisting `.DS_Store` was preserved. Browser screenshots are temporary artifacts outside the repository.
3. **Dependencies:** Added `next@16.3.8`, `react@19.3.0`, and `react-dom@19.3.0` for the application. Added `typescript@5.9.3`, `@types/node@24.19.1`, `@types/react@19.3.0`, and `@types/react-dom@19.3.0` for strict checking, plus `eslint@9.39.5` and `eslint-config-next@16.3.8` for the required lint checks. None removed; no styling, AI, persistence, or test framework added.
4. **Commands Run:** Read-only repository/document inspection (`pwd`, `cat`, `rg`, `git status`, `git diff --check`); `node --version`; `npm --version`; `git switch -c codex/t0001-project-skeleton`; npm registry checks for Next.js, its lint config, ESLint, React/JSX lint plugin peer ranges, and `braces`; the following application commands:

   ```sh
   npm --cache /private/tmp/research-tutor-npm-cache install --save-exact next@16.3.8 react@19 react-dom@19
   npm --cache /private/tmp/research-tutor-npm-cache install --save-dev --save-exact typescript@5 @types/node@24 @types/react@19 @types/react-dom@19 eslint@9 eslint-config-next@16.3.8
   npm --cache /private/tmp/research-tutor-npm-cache ci
   npm run lint
   npm run typecheck
   npm run build
   npm --cache /private/tmp/research-tutor-npm-cache audit --json
   npm --cache /private/tmp/research-tutor-npm-cache audit --omit=dev --json
   npm run dev -- --hostname 127.0.0.1
   ```

   Browser DOM, viewport, screenshot, disabled-control, and console inspection supplemented the shell commands. Final document-link/whitespace checks and Git staging/commit checks record the reviewable branch state.
5. **Build/Test Results:** Installation, lockfile reinstall, final lint, final strict type checking, and final production build passed. The initial lint failure was corrected and the final build includes the correction. No automated suite exists. Full audit has five high-severity development findings; production-only audit has zero.
6. **Manual Verification:** Run `npm ci`, then `npm run dev`, open the reported URL, and verify the product name, description, coming-soon notice, and disabled paper button. Repeat at desktop and narrow widths, inspect console, and run lint/typecheck/build. These checks were performed at 1280×900 and 375×812 with no overflow or console warnings/errors. No API configuration or sample paper is needed for T0001.
7. **Scope Confirmation:** Only T0001 was implemented. No actual upload, PDF processing, OpenAI, questions, grading, Supabase, authentication, or future-ticket functionality exists.
8. **Risks / Limitations:** Upload is a static placeholder. No automated suite, production-server browser check, or cross-browser matrix exists for this shell. The lint tooling audit/support findings in F008 need acceptance review; they were not hidden or fixed through incompatible dependency changes.
9. **Follow-Ups:** Review F008 and the T0001 evidence. After acceptance and merge, prepare T0002; do not implement it automatically. Recheck compatible patched lint tooling under a scoped follow-up if required.
10. **Documentation Updates:** Updated README setup/commands, T0001 status, this verification/report record, and F001/F008. After acceptance and merge, update `Repo_Current_State.md` to the real merged file structure/dependencies/scripts/results, mark T0001 `COMPLETE`, and promote eligible tickets. The merged-state snapshot, design, repository rules, and future tickets were not rewritten during implementation.

## T0001 — Frontend revision report

This report supplements the original skeleton record above. The requested revision remains on `codex/t0001-project-skeleton`, awaiting acceptance and merge.

1. **Summary:** Rebuilt the landing page around a Mantari-inspired editorial composition in plum, cream, and apricot. The hero renders three curved research sheets and dimensional mathematical symbols using a live Three.js scene. Added GSAP reveals, desktop scroll pinning, expanding descriptive panels, a fixed example-question carousel, section navigation, and a pause control.
2. **Files Changed:** Modified `README.md`, `docs/Tickets.md`, this guide, `package.json`, `package-lock.json`, `src/app/page.tsx`, `src/app/layout.tsx`, and `src/app/globals.css`. Created `src/components/landing-experience.tsx`, `src/components/research-scene.tsx`, `public/fonts/Geist-Variable.ttf`, `public/fonts/Geist-OFL.txt`, `public/fonts/helvetiker-regular.typeface.json`, and `public/fonts/Helvetiker-LICENSE.txt`. No tracked files deleted. Browser screenshots are temporary artifacts outside the repository.
3. **Dependencies:** Added `gsap@3.15.0` and `@gsap/react@2.1.2` for scoped page motion and ScrollTrigger cleanup; `three@0.186.1` for actual geometry, lighting, materials, and WebGL rendering; `@types/three@0.186.0` for strict types. The scene imports Three.js dynamically. No packages removed. The locally bundled font licenses and source links are recorded in README and the asset directory.
4. **Commands Run:** Inspected repository rules, ticket/design/state/verification documents, source, dependencies, and Git diff. Ran the three npm installs for GSAP/React, Three.js, and Three.js types using `--save-exact` and the temporary npm cache. Downloaded local Geist/font-license and Helvetiker font data from their upstream repositories with `curl -fsSL`. Ran `npm run lint`, `npm run typecheck`, `npm run build`, `npm audit --omit=dev --json`, and `git diff --check`. Used the in-app browser for UI interactions, DOM/layout reads, screenshots, and console checks. Compared saved paused screenshots using Node Buffer equality.
5. **Build/Test Results:** Final lint, strict type checking, and production build pass. Build prerenders `/`. Initial font-path, event typing, cleanup-variable lint errors, and a deprecated Three.js shadow-map warning were corrected. Production audit reports zero vulnerabilities; the existing five development audit findings remain in F008. No automated test suite exists or was added for the decorative frontend. Dev-server browser checks passed; a production-server browser session was not run.
6. **Manual Verification:** Checked 1440×960 and 375×812 layouts, plus the browser’s normal 1126×827 viewport. The hero canvas initialized successfully, paper curvature and glyph depth were visible, and positions/orientations changed over time. At desktop/mobile sizes, document width equaled viewport width and the headline occupied two lines. Pause changed the render-loop state to stopped; two paused viewport screenshots were byte-identical. Resume restarted rendering. Navigating away stopped the offscreen loop; returning to the hero restarted it. Primary CTA and footer return links changed the hash and scrolled to the intended sections. Panel buttons updated expanded content and the three-column desktop grid remained fully occupied. Next/previous carousel buttons changed and restored the displayed example. The paper button remained disabled and no file input exists. A fresh browser tab reported no warning/error console entries after corrections. Reduced-motion logic was inspected, but an actual operating-system preference change was not available through the browser tools.
7. **Scope Confirmation:** The user explicitly expanded T0001’s frontend scope and then requested floating 3D papers/equations. Only that frontend revision was implemented. The paper typography is decorative; the carousel contains fixed examples. No file selection, PDF extraction, generated learning content, AI, grading, storage, or authentication was added.
8. **Risks / Limitations:** The decorative scene requires WebGL2 and downloads a Three.js client chunk. Pixel ratio is capped at 1.5; animation stops when paused, hidden, or offscreen, and GPU resources are released on unmount. If scene initialization fails, the content and controls stay available. Actual reduced-motion preference switching, context-loss recovery, hardware performance benchmarking, and a cross-browser/device matrix remain unverified. Upload is still a placeholder.
9. **Follow-Ups:** Review this visual revision and F008; test operating-system reduced motion and representative devices during acceptance. Continue T0002 only after acceptance and merge, following a separate handoff.
10. **Documentation Updates:** Updated README dependencies/font provenance/motion behavior, T0001’s authorized scope and `VERIFY` status, and this revision record. After acceptance and merge, update `Repo_Current_State.md`, mark T0001 complete, and promote eligible tickets. No merged-state claim or future-ticket rewrite was made.

To reproduce the frontend checks: run `npm ci` and `npm run dev`; inspect `/` at desktop and 375px widths; pause/resume the hero; navigate to the lower sections and back; expand each descriptive panel; cycle the fixed examples; confirm the upload button is disabled; check the console; then run lint, typecheck, and build. Enable reduced motion in the operating system to complete the remaining preference check.

### T0001 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP. The project shell and authorized frontend revision meet the recorded acceptance criteria based on the documented install, lint, type, build, responsive-layout, interaction, and console checks. The implementation was merged to `main` before T0002.
- **Follow-ups:** Actual OS reduced-motion preference switching, context-loss recovery, low-end GPU performance, and cross-browser/device coverage were not verified. F008 development-tooling audit/support findings remain open. These are recorded follow-ups; no passing results are claimed.
- **Merge:** `codex/t0001-project-skeleton` merged to `main` on 2026-10-04 (America/Los_Angeles).
## T0002 — Research Paper Upload UI

The user authorized T0002 on the verified T0001 implementation baseline before T0001 acceptance and merge. This sequencing exception does not accept either ticket or change later ticket dependencies. The T0001 records above describe their original tested revisions; their disabled-upload observations are historical.

Use an existing local, nonempty PDF and a second PDF with a different name and size. Record the exact filenames and byte sizes without committing private paper content. Use a harmless text file, image, and a zero-byte file named with a `.pdf` extension for rejection checks. T0003 owns the public sample paper and parser; no research fixture or parser is required here.

1. Run the documented development server and open its reported local URL. Navigate to the paper selection area.
2. Select one PDF. Confirm its exact filename and readable size appear and a successful selection is announced. Confirm the UI describes selection rather than completed processing.
3. Replace it with the second valid PDF. Confirm the name and size update to the second file.
4. Try selecting a `.txt` file and an image, including by changing the native picker's file filter where supported. Confirm a clear error and no accepted invalid selection. Repeat while a valid PDF is selected; its metadata must remain intact.
5. Select a zero-byte `.pdf`. Confirm an explicit empty-file error and retention of any previous valid selection.
6. Reselect the same valid PDF and confirm it remains usable. Open the picker and cancel; confirm the previous selection remains. The picker may filter types, but filtering alone does not demonstrate runtime rejection.
7. Use only the keyboard to reach and activate the selection control. Confirm a visible focus indicator and programmatic labels for the file control. With a screen reader, confirm selected metadata and validation errors are announced without relying on color. Record screen-reader checks as pending unless performed.
8. Select a PDF with a long filename at desktop and a 375px viewport. Confirm the full filename remains accessible, metadata and controls are readable, and no horizontal overflow occurs.
9. Pause/resume the decorative scene before and after selection. Confirm selection does not reset the motion control or break the existing landing-page interactions.
10. Reload the page. Confirm the file selection returns to its initial state; nothing is retrieved from browser storage or a server.
11. Inspect console and network activity while selecting/replacing files. Confirm no upload, AI call, or processing request occurs. Existing development-server, page asset, and decorative font requests are unrelated to file selection.
12. Run applicable lint, strict type checking, the selection validation tests once their script exists, and the production build. Record the actual commands and results separately from the manual checklist.

The metadata contract accepts a case-insensitive `.pdf` filename with MIME type `application/pdf`, an empty MIME type, or `application/octet-stream`, and requires a nonzero byte size. Conflicting MIME types are rejected. Browser MIME reporting can vary, so use focused validation tests for MIME combinations the picker cannot reproduce. No arbitrary size ceiling is imposed. Acceptance here does not prove that file contents are a readable PDF; extraction and malformed-document handling belong to T0003.

### T0002 verification record

- **Date:** 2026-10-03 (America/Los_Angeles).
- **Branch/baseline:** `codex/t0002-paper-upload`, based on verified T0001 commit `0a57f06`; neither ticket is accepted or merged.
- **Environment:** macOS, Node.js 24.21.0, npm 11.19.0, Codex in-app browser, development server at `http://127.0.0.1:3000/#begin`. No credentials or external service configuration.
- **Inputs:** Temporary, generated files in `/private/tmp/research-tutor-t0002-inputs/`: `first-paper.pdf` (603 bytes), `A-long-research-paper-filename-for-mobile-layout-and-replacement-verification-without-horizontal-overflow.PDF` (1,703 bytes), `empty.pdf` (0 bytes), `notes.txt` (40 bytes), and `image.png` (68 bytes). These are harmless selection inputs, not a committed research fixture. The user's existing browser selection was preserved; all replacement and reload checks used a separate QA tab.
- **Software checks:** Integrated `npm test` passed all 27 tests in two suites. `npm run lint` passed with zero warnings; `npm run typecheck` passed, including test files; `npm run build` passed and prerendered `/`. `git diff --check` passed. Agents also ran the applicable checks in isolated worktrees. No packages were added or removed.
- **Browser selection:** The native chooser reported single-file mode. Selecting `notes.txt` initially showed the PDF error without accepting a file. Selecting `first-paper.pdf` showed its exact name and `603 B`, cleared the error, and changed the control to “Replace paper.” Invalid image and empty-PDF replacements each showed the appropriate error while retaining the previous valid name and size. Selecting the uppercase-extension second PDF updated the metadata to `1.7 KB` and cleared the error. Reselecting that same file succeeded.
- **Keyboard/accessibility:** Enter activated the selection button and opened the chooser. The focused button had a visible solid outline. DOM review confirmed descriptive labels, selection status, error alerts, and relationships to the control. Actual screen-reader announcements and a complete keyboard-only navigation pass remain pending. The chooser API rejected an empty file list; native picker cancellation was therefore not tested. Source review confirms a no-file event leaves state unchanged.
- **Layout/interactions:** At 375×812, the full long filename wrapped within the selection card, the button remained readable, and document width equaled the viewport's 375px. At 1440×960, document width equaled 1440px. Screenshots confirmed the mobile and normal desktop selection layout. Pause/resume retained the selected file; choosing a file while paused retained the paused motion state. Reloading the QA tab restored the initial empty selection. The existing page and scene were not redesigned.
- **Console/network boundary:** The QA tab reported no warning/error console entries. Source inspection found no upload, fetch, file reading, AI call, or browser storage in the component/helper. Runtime network capture was unavailable through the browser tools and remains a human check; source inspection is not a network trace.
- **Notices:** The Node test runner emitted `MODULE_TYPELESS_PACKAGE_JSON` while loading the TypeScript helper; tests passed. npm emitted its existing environment `http-proxy` notice. Locked installs retained the previously recorded development tooling findings in F008; dependencies and the lockfile are unchanged.
- **AI educational quality:** Not applicable; T0002 makes no AI calls or learning content.
- **Review:** Independent agent code/scope review and coordinator diff review found no blocking defects or integration conflicts. Native picker cancellation, screen-reader announcements, full keyboard navigation, and runtime network observation remain for acceptance review. No production-server browser session or cross-browser matrix was run. Ticket status is `VERIFY`; `Repo_Current_State.md` remains unchanged pending acceptance and authorized merge.

### T0002 orchestration record

| Agent | Worktree / branch | Assignment and result |
| --- | --- | --- |
| `/root/upload_ui` | `/private/tmp/research-tutor-t0002-ui`, `codex/t0002-upload-ui` | Upload component and its CSS; completed and integrated after review. |
| `/root/upload_validation` | `/private/tmp/research-tutor-t0002-validation`, `codex/t0002-upload-validation` | Metadata validation, size formatting, and focused tests; completed and integrated after review. |
| `/root/upload_verification` | `/private/tmp/research-tutor-t0002-verification`, `codex/t0002-upload-verification` | README/checklist changes and independent integrated code review; completed. Coordinator recorded observed results. |

All agents read the relevant rules and docs before implementation, stayed within their assigned areas, and did not merge. The coordinator owns landing-page integration, the test script, TypeScript test inclusion, ticket status, and the final evidence record. No overlapping code edits or integration conflicts were found. Agent worktrees are retained. Review and merge T0001 before T0002; the agent branches are component workspaces, not separate ticket merge candidates.

### T0002 completion report

1. **Summary:** Implemented local single-PDF selection and replacement, filename and readable size display, and actionable invalid-type/empty-file errors. Invalid replacement preserves the previous valid `File` in React state. Added focused metadata and size-format tests. T0002 is `VERIFY`, awaiting acceptance and merge.
2. **Files Changed:** Created `src/components/paper-upload.tsx`, `src/components/paper-upload.module.css`, `src/lib/paper-file.ts`, and `tests/paper-file.test.mts`. Modified `src/components/landing-experience.tsx`, `src/app/globals.css`, `package.json`, `tsconfig.json`, `README.md`, `docs/Tickets.md`, and this guide. No files deleted. Removed only obsolete upload-placeholder styles. Temporary test files/screenshots and generated build outputs are outside the tracked change.
3. **Dependencies:** None added or removed. Tests use Node 24's built-in runner and TypeScript support. The lockfile is unchanged. Enabled TypeScript-extension imports under the existing `noEmit` configuration and included `.mts` tests in strict checking.
4. **Commands Run:** Repository/document/source inspection with `rg`, `cat`, `sed`, `git status`, `git diff`, and `git worktree list`; Git branch/worktree creation; locked `npm ci` installs in implementation worktrees; `node --test tests/paper-file.test.mts` and the integrated `npm test`; `npm run lint`; `npm run typecheck`; `npm run build`; `git diff --check`; `npm run dev -- --hostname 127.0.0.1`. Integration copied only assigned files, generated harmless temporary browser inputs, and updated verification/status documentation with Python file operations. In-app browser checks used native chooser selections, keyboard activation, DOM/layout inspection, screenshots, motion controls, reload, and console inspection. Git staging, staged whitespace review, and commit preserve the final reviewed branch; no merge was performed.
5. **Build/Test Results:** 27 tests passed; lint, strict types, production build, and whitespace checks passed. Independent review found no blocking issue. The module-type and npm notices above did not fail checks. A production-server browser session, runtime network capture, and device/browser matrix were not run.
6. **Manual Verification:** Follow steps 1–12 above with the recorded temporary inputs. Observed selection, replacement, initial invalid-type rejection, invalid image/empty replacements preserving state, same-file reselection, keyboard Enter activation/focus outline, mobile wrapping/no overflow, motion-state preservation, reload loss, and clean console. Native picker cancellation, actual screen-reader announcements, complete keyboard navigation, and runtime network inspection remain for a human; no passing result is claimed for them.
7. **Scope Confirmation:** Implemented only T0002. The user's explicit instruction authorized using unmerged T0001 as the baseline; this does not accept either ticket or relax other ticket gates. No PDF extraction, content validation, remote upload, API, AI, storage, persistence, or learning functionality was implemented. Existing motion architecture and dependencies were preserved.
8. **Risks / Limitations:** Metadata validation cannot prove a file contains a readable PDF; a renamed file can pass. MIME reporting varies, so blank/generic binary types are accepted with a PDF extension. No arbitrary size ceiling was added. Local selection is lost on reload. Human verification limitations are listed above. Repeating the identical invalid-file error may not produce a new screen-reader announcement and needs actual assistive-technology review.
9. **Follow-Ups:** T0003 owns PDF content extraction, malformed-content handling, and the public research fixture; it was not started. Complete the pending acceptance checks. Existing F008 development tooling findings remain separate work. No new architecture or additional implementation ticket is required by this change.
10. **Documentation Updates:** Updated README behavior/test command, T0002's authorized handoff and `VERIFY` status, and this checklist/evidence/orchestration/completion record. After acceptance and authorized merge in T0001→T0002 order, update `Repo_Current_State.md`, mark the accepted tickets `COMPLETE`, and establish the next eligible handoff. The accepted-state snapshot, design, repository rules, and future ticket scope remain unchanged.

## T0002 — Monochrome gradient-descent revision

User-authorized frontend extension, dated 2026-10-03 (America/Los_Angeles), on `codex/t0002-paper-upload`, based on `81f9223`. The earlier visual and selection records describe their tested revisions; this replaces the decorative paper scene while preserving local selection behavior.

1. **Summary:** Replaced plum/cream colors with black, white, and neutral grays. Added a centered two-line Outfit hero with two contrasting CTAs, a full-width live loss landscape, contour lines, moving descent particles and trails, and a marked minimum. Preserved expanding panels and example carousel; added a restrained text marquee, scroll-scrubbed paragraph, and inline contour visual using the requested design skill.
2. **Files Changed:** Modified `src/app/globals.css`, `src/app/layout.tsx`, `src/components/landing-experience.tsx`, `src/components/paper-upload.module.css`, `src/components/research-scene.tsx`, `README.md`, `docs/Tickets.md`, and this guide. Created `src/lib/gradient-descent.ts`, `tests/gradient-descent.test.mts`, `public/fonts/Outfit-Variable.ttf`, and `public/fonts/Outfit-OFL.txt`. No files deleted. Earlier font assets/licenses remain; the new scene no longer fetches an equation font. Screenshots are temporary artifacts outside the repository.
3. **Dependencies:** None added or removed; package files and lockfile are unchanged. Reused Three.js, GSAP, React, and the built-in Node test runner. Outfit is a locally bundled SIL Open Font License asset from the Google Fonts repository; source and license are documented in README.
4. **Commands Run:** Read repository rules/design/tickets/state/issues/manual guide and the requested skill; inspected source/status/diffs with `cat`, `sed`, `rg`, `git status`, `git diff`, and `git diff --check`. Used deterministic Python RNG with prompt-length seed 139, then normal file/patch tools for implementation. Downloaded the font and its license with `curl -fsSL` from the Google Fonts Outfit directory. Ran `file public/fonts/Outfit-Variable.ttf`, `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`. Used the existing development server and in-app browser for DOM/layout checks, screenshots, native file selection, controls, reload, and console checks. Finalization uses explicit-file `git add`, `git diff --cached --check`, staged diff review, and `git commit`; Git history records the resulting unmerged revision.
5. **Build/Test Results:** All 30 tests passed: the existing 27 PDF checks and three numerical tests covering the minimum, analytic derivatives against finite differences, and monotonic decrease/convergence from all three displayed starting points. Lint passed with zero warnings, strict types passed, and the final production build prerendered `/`. Whitespace checks passed. Existing npm environment and Node module-type notices remain non-failing; no tooling dependencies were changed. No production-server browser session or hardware benchmark was run.
6. **Manual Verification:** In the Codex in-app browser, inspect `/` at 1440×960, 1280×900, and 375×812. The scene reached `ready`, rendered genuine shaded geometry with a grid/contours and moving markers, and desktop/mobile document width equaled viewport width. The heading occupied two lines (desktop height/line height approximately 206.94/103.475px; mobile 112.80/56.4px). A fresh reload verified the final higher camera reveals the valley and minimum. Pause set rendering to stopped and two final paused screenshots were byte-identical; resume restarted it. Navigating to selection stopped offscreen rendering. Expanding “Follow the idea” updated its expanded state; next/previous example controls changed/restored the example. In the new palette, keyboard Enter selected `first-paper.pdf` (603 bytes), and attempting `notes.txt` showed the error while retaining the PDF. Pause/resume preserved that selection. Reload reset selection. No warning/error console entries appeared. Actual OS reduced-motion preference switching, screen-reader announcements, native picker cancellation, full keyboard navigation, runtime network capture, and a device/browser matrix remain pending as previously recorded.
7. **Scope Confirmation:** Implemented only the user's explicit monochrome/simulation frontend revision on the existing ticket branch. This expands the frontend areas by user authorization; it does not advance the roadmap. The numerical model is decorative and independent of selected paper content. No extraction, provider call, generated educational content, storage, persistence, or learning-stage changes were added. Selection logic is unchanged.
8. **Risks / Limitations:** WebGL2 is required for the scene, with content and controls available if initialization fails. Pixel ratio remains capped at 1.5, animation stops when paused/offscreen/hidden, and resources are disposed on cleanup. The model is a smooth synthetic convex bowl rather than training a neural network. Paths replay and are interpolated for continuous visual motion. Actual reduced-motion preference changes, context-loss recovery, and low-end GPU performance remain unverified. Earlier selection limitations still apply.
9. **Follow-Ups:** Complete the pending accessibility/device acceptance checks and review the visual revision. T0003 extraction and F008 tooling concerns remain separate work; neither was implemented. No additional package or architecture ticket is required.
10. **Documentation Updates:** Updated README scene/font provenance and test description, the explicit T0002 frontend authorization, and this verification/completion record. Both tickets remain unmerged and `VERIFY`. After acceptance and authorized merge, update the merged-state snapshot and ticket statuses in T0001→T0002 order; do not start a future ticket automatically.

**Final review — 2026-10-04 (America/Los_Angeles):** Reviewed all modified/new files, including the font/license and numerical tests, plus both saved desktop/mobile screenshots. No blocking code or visual issue was found; application code was preserved. Re-ran `npm test` (30 passed), `npm run lint`, `npm run typecheck`, and `npm run build` successfully. Restarted the development server with `npm run dev -- --hostname 127.0.0.1`; sandbox port binding initially failed with `EPERM`, and the authorized retry succeeded. A fresh QA tab then rendered the scene as `ready` at 1280×720 with document width 1280px and a two-line heading. Pause/resume changed `data-animating` from false to true; the primary CTA updated navigation to the selection section, whose empty-state text was present. After navigation settled, the selection section was 23.86px below the viewport top and `data-animating` was false, confirming offscreen suspension again. No warning/error console entries appeared. The existing selection checks above remain the evidence for native file selection; they were not repeated during this final review. No existing user tab was navigated or reloaded. Normalized one trailing space in the new font license without changing its text. Git index writes required an authorized retry outside the sandbox; staged whitespace and scope checks passed. The pending checks above remain unverified. AI educational quality is not applicable to this decorative revision. `Repo_Current_State.md`, dependencies, ticket statuses, and future-ticket scope remain unchanged.

To reproduce: run `npm ci` and `npm run dev`, open `/`, compare the desktop and 375px layouts, watch particles descend toward the ring, pause/resume, navigate to selection and back, exercise one feature panel and carousel navigation, select a PDF and attempt an invalid replacement, inspect console/network, then run tests/lint/types/build. Enable reduced motion through the OS to finish that preference check. Screenshots were taken in a separate QA tab, preserving the user's existing selected file.

### T0002 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP. Local PDF selection, replacement, metadata display, rejection of invalid selections, and the monochrome gradient-descent revision meet the recorded T0002 criteria. The merged branch passed the integrated 30-test suite, lint, strict type check, production build, and whitespace check.
- **Follow-ups:** Native picker cancellation, actual screen-reader announcements, complete keyboard-only navigation, runtime network capture, operating-system reduced-motion switching, context-loss recovery, low-end GPU performance, and cross-browser/device coverage remain unverified. Source review found no file upload, AI call, or persistence path, but that is not a runtime network trace. F008 remains open as a nonblocking tooling follow-up.
- **Merge:** `codex/t0002-paper-upload` merged to `main` on 2026-10-04 (America/Los_Angeles), after T0001.

## Standard sample paper

T0003 selects one public/open text-based paper, saves `fixtures/papers/sample-paper.pdf`, and records title, authors, source URL, reuse terms, and a checksum alongside the fixture. Use that same input for subsequent manual checks. Do not imply a paper exists until it has been added.

Additional equation-heavy, two-column, image-only, or malformed fixtures are later work unless required by the active ticket. Identify the actual input used for each failure check.

## T0003 — PDF Text Extraction

1. Run the application and open the paper selection area. Select `fixtures/papers/sample-paper.pdf`, then choose **Extract text**. Confirm the filename, readable paper text, and an extracted status appear. Compare the title, author line, abstract, and several paragraphs with the [publisher's article](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0230416).
2. Replace the sample with a different valid text PDF and extract it. Confirm only the new file's text is shown. Try an invalid replacement and confirm existing selection and result remain usable.
3. Try malformed PDF bytes, recording the exact filename. Confirm extraction fails with a clear error and the page remains usable.
4. Try a valid image-only or scanned PDF if one is available, recording the exact filename. Confirm the no-selectable-text message explains the OCR limitation. OCR is not part of this ticket.
5. Inspect the browser console for warnings or errors. Inspect runtime network activity if the browser provides a network trace and record the observed requests; source inspection is not a runtime trace.
6. Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0003 verification record

- **Date/environment:** 2026-10-04 (America/Los_Angeles); Node.js 24, npm 11, Codex in-app browser, local production build at `http://localhost:3001`.
- **Fixture and provenance:** `fixtures/papers/sample-paper.pdf` (973,474 bytes); title, authors, publisher URL, article-level CC BY terms, and SHA-256 are recorded in `fixtures/papers/README.md`. The displayed title, author line, abstract, and opening paragraphs matched the publisher article.
- **Focused checks:** `npm test` passed all 33 tests, including sample extraction, malformed bytes, and a valid PDF with no text. `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed.
- **Browser extraction and selection/replacement:** Selected `sample-paper.pdf` (950.7 KB shown in the UI), extracted 68,686 characters of readable text, and confirmed the title and Abstract. Replaced it with the malformed and image-only test inputs below, then selected `sample-paper.pdf` again; the prior result cleared on replacement and extraction succeeded again.
- **Malformed PDF:** `/private/tmp/t0003-malformed.pdf` (9-byte file containing `not a PDF`). Extraction showed “This file could not be read as a PDF. Choose a valid, unprotected PDF and try again.” The page remained usable.
- **Image-only PDF:** `/private/tmp/t0003-image-only.pdf`, generated locally from a 1×1 PNG with macOS `sips`; it contains no selectable text. Extraction showed “No selectable text was found. This may be a scanned or image-only PDF; OCR is not available.”
- **Console/network:** The in-app browser showed no console warnings or errors during selection, replacement, and extraction. A runtime network trace was not available, so network behavior remains unverified; source inspection is not reported as a trace.
- **External browser follow-up:** The user reported that the file chooser did not open at `http://127.0.0.1:3001` in their regular browser, while it worked in Codex preview. The chooser trigger now uses native label activation for the file input, and the rebuilt production server was restarted on that address. The user's regular browser could not be inspected because no Chrome browser extension is connected; direct retest remains pending as an accepted follow-up.
- **AI educational quality:** Not applicable; T0003 does not generate learning content.

### T0003 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP on 2026-10-04. The extraction behavior, public sample provenance, focused failure checks, and automated verification were accepted. The user's external-browser chooser retest and runtime network capture remain unverified follow-ups.
- **Merge:** `codex/t0003-pdf-extraction` fast-forwarded to `main` at `7c53a9b` on 2026-10-04 (America/Los_Angeles).

## T0004 — Paper Section Model

1. Run `npm run dev`, select `fixtures/papers/sample-paper.pdf`, and choose **Extract text**.
2. Confirm the ordered titles include Front matter, Abstract, Introduction, Materials and methods, Results, Discussion, and Conclusion.
3. Expand Abstract and Results. Confirm their extracted content is readable and the displayed section numbers follow the title order.
4. For an unconventional-heading check, extract a text PDF whose standalone headings are not among the supported names. Confirm it appears in one **Full text** section and its text remains available. For a mixed-heading check, use a PDF with at least one recognized and one unfamiliar heading; confirm the unfamiliar heading and its text remain in the surrounding section.
5. For absent headings, extract a text PDF without standalone headings. Confirm all text remains available under **Full text**.
6. Inspect the browser console, then run the focused section test, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0004 verification record

- **Date/environment:** 2026-10-04 (America/Los_Angeles); Node.js 24, npm 11. Development browser verification was attempted against the local app, but the in-app browser could not connect to the running localhost server, so UI interaction and console inspection remain pending.
- **Input and detector result:** `fixtures/papers/sample-paper.pdf`. The extracted sample was split into seven ordered sections: Front matter, Abstract, Introduction, Materials and methods, Results, Discussion, and Conclusion. Text before the first recognized heading was retained as Front matter.
- **Focused checks:** `node --experimental-strip-types --test tests/paper-sections.test.mts` passed all four tests. They cover the standard sample, numbered/case/ampersand heading variations, absent and unfamiliar headings using the Full text fallback, and preservation of preamble and unfamiliar text around known headings.
- **Automated checks:** `npm test` passed all 37 tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed. Node emitted the existing module-type notices for TypeScript test imports, and npm reported the preexisting unknown `http-proxy` configuration; neither affected results.
- **Manual results:** Not completed. The local development server returned HTTP 200 to a local command, but the in-app browser reported connection refused for localhost. No UI or browser-console result is claimed.
- **Pending human steps:** Complete checklist steps 1–5 in a browser: inspect sample headings and order, open section content, and exercise unfamiliar and absent headings with text PDFs. Record the exact alternate filenames and observed results.
- **AI educational quality:** Not applicable; T0004 only structures extracted text.

### T0004 acceptance review

- **Decision:** ACCEPT by the user on 2026-10-04. The remaining browser and alternate-input checks are recorded as follow-ups.
- **Merge:** `codex/t0004-paper-sections` fast-forwarded to `main` at `517f852` on 2026-10-04 (America/Los_Angeles).
## T0005 — Gemini API integration

1. Create or select a Gemini API key in [Google AI Studio](https://aistudio.google.com/app/apikey). Review the [Gemini API free-tier pricing and quota](https://ai.google.dev/gemini-api/docs/pricing); free availability depends on the selected model, account, region, and current limits.
2. Copy `.env.example` to `.env.local`, set `GEMINI_API_KEY` locally, and keep `GEMINI_MODEL=gemini-3.1-flash-lite` unless choosing another model available to the key. Never send credentials in chat or include them in commands, logs, screenshots, source files, or browser code. Restart the development server after environment changes.
3. POST to `http://localhost:3000/api/internal/gemini-check`. Confirm success. The fixed server request allows at most eight output tokens and has a 15-second timeout.
4. Without configuration, confirm HTTP 503 and `GEMINI_NOT_CONFIGURED`. Error mapping for authentication, quota, outage, timeout, and unexpected failures is covered by focused tests; do not induce failures by exposing a real key.
5. Inspect the response, client JavaScript, and server logs. Confirm the key and generated model output are absent.
6. Confirm the route returns `404` in a production runtime. Run the focused Gemini error test, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0005 verification record

- **Date/environment:** 2026-10-04 (America/Los_Angeles); macOS, Node.js 24.21.0, npm 11.19.0; isolated worktree on `codex/t0005-openai-foundation`.
- **Provider selection:** At the user's direction, the earlier FreeLLMAPI trial was superseded by the official Gemini API. Its local process was stopped before account credentials or provider keys were entered. Gemini is implemented with the server's built-in `fetch` and Google's `x-goog-api-key` header.
- **Automated checks:** The focused Gemini error test passed all four cases; `npm test` passed all 37 tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed after the provider switch.
- **Live configuration:** The user configured `GEMINI_API_KEY` in the ignored local `.env.local` file. The key was not printed or added to source control.
- **Controlled provider request:** POST to `http://127.0.0.1:3016/api/internal/gemini-check` returned HTTP 200 with `{"ok":true,"message":"The controlled Gemini request succeeded."}`. The response contained no key or generated model text.
- **Browser and credential inspection:** The app landing page loaded in the in-app browser and displayed no credential. The built production client assets under `.next/static` were scanned for `GEMINI_API_KEY`; there were no matches. The JSON route response was inspected with a local HTTP request rather than displayed in the browser.
- **Missing configuration:** POST to `http://127.0.0.1:3016/api/internal/gemini-check` returned HTTP 503 with `GEMINI_NOT_CONFIGURED` and the safe setup message. The development server log showed only the route, status, and timing; no credential or provider request was logged.
- **Production route:** POST to `http://127.0.0.1:3200/api/internal/gemini-check` returned HTTP 404 with `{"error":"Not found."}`. The production request generated no key-bearing output.
- **Remaining manual steps:** If desired, inspect the development response in browser developer tools. The one live request and its server log were checked locally. The key must not be shared in chat. Provider failures are verified through safe error mapping tests rather than a live failure.
- **AI educational quality:** Not applicable; this ticket verifies provider connectivity only and does not generate learning content.

### T0005 acceptance review

- **Decision:** ACCEPT by the user on 2026-10-04 after the controlled Gemini request returned HTTP 200.
- **Merge:** `codex/t0005-openai-foundation` merged to `main` at `c8cf8b3` on 2026-10-04 (America/Los_Angeles).

## T0006 — Software correctness

After prerequisites and question generation exist:

1. Start the application and load the standard sample paper.
2. Select Introduction or the documented equivalent section.
3. Generate questions and confirm a nonempty set appears.
4. Confirm each visible question includes its type, difficulty, and text.
5. Compare questions with the selected section, confirming section references and answerability.
6. Generate several sets and check the UI remains usable.
7. Inject a controlled malformed response using the implementation's test or internal verification path. Confirm validation rejects it and the UI offers recovery. Repetition alone does not prove malformed-output handling.
8. Exercise a controlled provider failure and retry.
9. Check the console and run the documented software checks.

Current result: **See the T0006 software verification record below.** Introduction generation was verified in the browser on 2026-10-05; injected failure recovery remains pending.

## T0006 — Structured Question Generation

1. Configure `GEMINI_API_KEY` in the ignored `.env.local` file and restart the development server. Do not paste the key into chat, commands, logs, screenshots, source, or browser code.
2. Run the app, select `fixtures/papers/sample-paper.pdf`, extract text, and choose Introduction (or another section no longer than 100,000 characters) in the question-generation selector.
3. Generate questions. Confirm one question of each type appears with a difficulty and question text, and that the source section is identified. Expected concepts and grading rubrics must not appear in the question UI. Optional hints should remain collapsed until opened.
4. Generate another set and change the selected section. Confirm the displayed set reflects the newly selected source section and the controls allow retry after a failure.
5. Exercise malformed output through the focused parser test with non-JSON, incomplete fields, missing question types, and duplicate questions. Confirm the parser rejects each output and the UI presents a retryable message for an invalid endpoint response.
6. Exercise a provider failure through the safe error mapping test. Confirm HTTP/provider errors are sanitized and the generation button remains available to retry.
7. Inspect the browser-visible response and built client assets for credentials. Confirm the Gemini key is only read by server-side code and does not appear in the response or client bundle.
8. Compare each question, expected concept, and rubric with its selected section. Check that applications require a reasoned transfer, that critique questions are answerable from that section, and that questions within each set are distinct.
9. Run the focused question-generation check, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0006 software verification record

- **Date/environment:** 2026-10-04 (America/Los_Angeles); Node.js 24.21.0, npm 11.19.0; branch `codex/t0006-question-generation` from accepted `d84b7d9`.
- **Input and endpoint:** `fixtures/papers/sample-paper.pdf`; extracted and selected Introduction, Materials and methods, Results, Discussion, and Conclusion. The final endpoint accepts section content up to 100,000 characters. The active local route returned 25 complete sets (four questions each) that passed the full `QuestionSetSchema` check. Several samples were then regenerated or editorially revised during the quality review; the final set is recorded in `docs/T0006_Question_Quality_Evaluation.md`.
- **Focused checks:** `node --test tests/question-generation.test.mts` passed after malformed JSON, incomplete schema, missing question types, duplicate question, and server-owned source/ID cases were added. `tests/gemini-errors.test.mts` covers safe invalid-output, authentication, quota, outage, timeout, and unknown-error mapping.
- **Automated checks:** `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed on the final implementation. `npm test` ran 46 tests. The existing npm `http-proxy` notice, existing TypeScript test module-type notices, and existing development dependency audit findings in F008 remain non-failing.
- **Provider behavior:** The configured `gemini-3.1-flash-lite` endpoint returned valid structured output after Zod validation. Transient provider 5xx responses occurred during the evaluation; the route returned sanitized HTTP 503 `GEMINI_UNAVAILABLE`, and evaluation requests succeeded after retry. No key or raw provider message was printed.
- **Security inspection:** The generation client imports `server-only`, reads `GEMINI_API_KEY` only in server code, and sends the key in the provider request header. The built client assets were searched for the credential variable name; no match was present. A runtime browser network trace was unavailable.
- **Browser/manual observations:** On 2026-10-05, the in-app browser opened the local app with the 74.9 MB MAUSAM paper already extracted. Introduction (35,089 characters) failed with a section-size validation alert under the original 24,000-character limit; Methods (6,759 characters) had already generated successfully. After raising the validated section limit to 100,000, retrying Introduction produced four visible questions (one of each type), each with difficulty, text, and the Introduction source label. The page showed no expected concepts or rubric, the hints remained collapsed, and the browser console had no errors.
- **Pending human steps:** Exercise an invalid model-response retry and provider-failure retry through the UI. Schema rejection, sanitized provider errors, and retry-capable UI controls are covered by code inspection and focused checks, but those failure states have not been injected into the browser session. The 25-sample educational-quality review is documented separately.
- **AI educational quality:** Recorded separately in `docs/T0006_Question_Quality_Evaluation.md`. The final 25-sample evaluation meets the grounding, answerability, question-type, redundancy, and per-dimension score thresholds after documented prompt revisions and corrections.

### T0006 acceptance review

- **Decision:** ACCEPT by the user on 2026-10-05 after browser retest and review of the separate 25-sample educational-quality evaluation. Merged to `main` as `216982d2d9022b14b190a2ee9dc6611a1d039ca9`.

## T0007 — Question Answer Interface

1. Configure `GEMINI_API_KEY` locally if needed, start the app, select `fixtures/papers/sample-paper.pdf`, extract text, and generate a question set from Introduction (or another available section).
2. Confirm exactly one generated question is shown at a time with its type and difficulty. Confirm the question counter and Previous/Next controls reflect its position; Previous is disabled on the first question and Next on the last.
3. Enter a distinct response to question 1 and submit it. Confirm the UI says it was submitted for that question in this tab and makes no grading or feedback claim.
4. Move to question 2, enter a different response, and submit it.
5. Move backward to question 1 and forward to question 2. Confirm each response remains with its original question and its saved status is shown.
6. Edit a submitted response without submitting again. Confirm the UI indicates there are unsubmitted changes; submit again and confirm the saved status returns.
7. Generate a new set or select a different section. Confirm the previous set's local answers do not appear in the new set.
8. Inspect the browser console, then run the focused component lint, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0007 verification record

- **Date/environment:** 2026-10-05 (America/Los_Angeles); Node.js 24.21.0, npm 11.19.0; branch `codex/t0007-question-answer-ui` from accepted main commit `7361bdb`.
- **Focused checks:** `npx eslint src/components/paper-upload.tsx --max-warnings=0` passed.
- **Automated checks:** `npm test` passed all 46 tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed. Existing npm `http-proxy` configuration and TypeScript module-type notices appeared; they did not fail the checks.
- **Manual observations:** The local app loaded in the in-app browser at `http://127.0.0.1:3000`. During the user's browser test, `POST /api/questions` returned 200. Typing a response then produced a `TypeError` because the input handler read `event.currentTarget` inside a deferred state updater. The handler now captures the input value before scheduling the updater. The automated checks pass after this correction; a post-fix browser retest was not observed.
- **Pending human steps:** Retest answer entry and submission, then submit two different answers and navigate backward and forward to confirm each remains with its question. The user approved T0007; these post-fix manual observations remain a follow-up.
- **AI educational quality:** Not applicable; T0007 stores local response text and does not grade it.

## T0006 — Educational quality gate

Software success is separate from question usefulness. Evaluate **five representative paper sections × five generated sets = 25 samples**. Sections can come from the standard paper where suitable; document any extra source and reuse terms. Record section/source, generation configuration, generated set, and review findings so the judgment is reproducible.

Use these dimensions for each generated set, identifying offending questions where needed:

| Dimension | Assessment |
| --- | --- |
| Grounded in the paper | Yes/no; cite supporting section text |
| Tests understanding | 1–5, with reason |
| Answerable from the section | Yes/no |
| Useful difficulty | 1–5, with reason |
| Duplicate or redundant | Yes/no; identify duplicates |
| Good rubric | 1–5, with reason |

Use this acceptance standard for the 25 samples:

- Every sample is grounded in its cited section and answerable from that section.
- The overall set covers understanding, mechanism, application, and critique question types.
- No sample has an unresolved duplicate or redundant question.
- For each rated dimension—tests understanding, useful difficulty, and rubric quality—at least 20 of 25 samples score 4 or 5, and no sample scores below 3.

Record the distribution and failure examples, not only an average. Correct and re-evaluate any sample that fails a criterion. Do not accept the quality gate unless every criterion passes. The acceptance review must explicitly judge the quality evidence before T0007/T0008/T0010 proceed. If the run misses a threshold, keep the subsystem in review or return it to implementation instead of advancing dependent tickets.

## Other AI features

- **T0008:** See the dedicated structured answer grading checklist and verification record below.
- **T0009:** Confirm guides prepare the user to read the selected section without replacing the original text or revealing checkpoint answers.
- **T0010:** Verify application-controlled stages end to end, including recovery and the final section; see the checklist below.

## T0011 — Supabase Foundation

### Exact manual database verification

1. Create or select a non-production Supabase project. In its SQL Editor, run `supabase/migrations/202610050001_supabase_foundation.sql`. Confirm it completes and creates `public.verify_database_access()`; it creates no tables or user records.
2. In the project Connect dialog or API keys settings, copy the project URL and a secret API key (`sb_secret_...`). Put them in the ignored `.env.local` as `SUPABASE_URL=...` and `SUPABASE_SECRET_KEY=...` (without `NEXT_PUBLIC_`), then restart `npm run dev`. Do not paste the key into a command, client-side code, or a log. The key authorizes the database function as Postgres `service_role`.
3. Run `curl -i http://localhost:3000/api/internal/database-check`. Expect HTTP 200 and `{"ok":true,"message":"Supabase database access is configured."}`. This operation invokes only the fixed no-argument SQL function.
4. Stop the server, temporarily remove one or both Supabase settings from `.env.local`, restart, and repeat the curl request. Expect HTTP 503 and `SUPABASE_NOT_CONFIGURED`, with the missing variable names and no credential values. Restore settings and restart afterward.
5. With settings present, verify the migration function grant is limited to `service_role` (the migration revokes execute from `PUBLIC`, `anon`, and `authenticated`). Optionally exercise a rejected request using an invalid local URL or a development project where the migration has not been applied; expect HTTP 502 and the sanitized `SUPABASE_CHECK_FAILED` message, with no raw provider/database detail.
6. Verify the operation is unavailable outside development (HTTP 404), then complete the existing local learning loop using the T0010 checklist. Confirm selecting, extracting, guiding, answering, and grading a paper still work and no data is saved by this ticket.

### T0011 software verification record

- **Date/environment:** 2026-10-05 (America/Los_Angeles); Node.js 24/npm 11; branch `codex/t0011-supabase-foundation`, created from clean `main` at `b75c796`.
- **Access boundary:** Browser code has no database client. `SUPABASE_SECRET_KEY` is read only in a `server-only` module. A development-only, fixed RPC check accepts no input, and the migration grants execution only to Postgres `service_role`; no application table or user data is introduced. Future records still require explicit authorization/ownership checks because the secret key bypasses RLS.
- **Automated checks:** `npm test` passed all 62 tests, including two Supabase configuration tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed. Existing npm `http-proxy` configuration and Node module-type notices were non-failing.
- **Missing-configuration route observation:** `curl -i --max-time 5 http://127.0.0.1:3000/api/internal/database-check` against the already-running local development server returned HTTP 503 with `SUPABASE_NOT_CONFIGURED` and the expected setup message. No credential values were returned. An additional development-server launch could not run because port 3000 and the shared Next.js build directory were already in use; the existing server was left running.
- **Live database/manual results:** The user reported that the migration ran successfully in Supabase SQL Editor. Afterward, the local endpoint returned HTTP 200 with `Supabase database access is configured.`; this verifies configured database access through the fixed RPC. The user reported completing the full learning flow. A production server started from the verified build returned HTTP 404 for `/api/internal/database-check`. The SQL privilege query returned `true, false, false` for `service_role`, `anon`, and `authenticated`, respectively. The learning-flow result is user-reported, not independently observed step by step.

These checks also require separate software and educational-quality findings. Checklists for other tickets are in `Tickets.md`.

## T0013 — Paper Learning Results

### Manual verification steps

1. Configure the same non-production database/profile used for T0012. Select and extract a paper with saved attempts. Confirm **Paper learning results** displays only attempts matching that paper's extracted-text SHA-256 ID.
2. Compare **Questions answered** with saved submissions, counting each repeated submission separately. Check **Average score** by converting each attempt to `score / maxScore × 100`, then averaging those percentages. For example, `1/2` and `3/4` should produce **62.5%** across two submissions.
3. Confirm concepts appear in the right lists. If a concept has both a correct and missing classification across repeats, the latest attempt's classification is shown.
4. Select and extract a second paper with saved attempts. Confirm only its count, score, and concepts appear. Return to the first paper and confirm its summary returns unchanged.
5. Select and extract a paper with no saved attempts. Confirm the empty-paper message appears without stale values from the prior paper. Before selecting/extracting a paper, confirm the UI asks for a paper rather than listing profile-wide records.
6. Simulate attempt-load failure and use **Retry loading**. Confirm the error state is replaced by that selected paper's results after recovery. Inspect the browser console.
7. Run `node --test tests/paper-results.test.mts`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0013 software verification record

- **Repeat semantics:** Every saved submission is one answered question, so repeated answers count separately. Scores are normalized individually to percentages before averaging, independent of each rubric's maximum. Concept names are deduplicated case-insensitively; when a concept appears in both correct and missing classifications, the newest attempt wins (ID descending breaks equal timestamp ties).
- **Focused calculation observations:** `1/2` and `3/4` normalize to `50%` and `75%`, yielding `62.5%`; two attempts count as two answers. With the second attempt marking “Outcome” correct and “Mechanism” missing, those are the resulting lists despite their opposite earlier classifications. A saved attempt for a second paper is excluded. An empty selected paper yields zero questions, `0%`, and empty concept lists.
- **Manual observations:** In the in-app browser at `http://127.0.0.1:3000/`, the initial results region showed “Select and extract a paper to view its learning results.” The attempt to open the native chooser for the committed sample PDF timed out after five seconds, so no paper was selected and no saved answer details were inspected. Browser console had no warnings or errors. Automated focused cases use manually calculated expected values.
- **Pending human steps:** Complete steps 1–6 above against the configured non-production database with two papers, including repeat submissions and a controlled load failure. The native PDF chooser and selected-paper UI have not been observed. Software checks and AI educational quality should be recorded separately; educational quality is not part of this deterministic summary ticket.

### T0013 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP by the user on 2026-10-06 after reviewing the local results view. The calculated cases pass; browser checks requiring saved attempts remain pending.
- **Merge:** Fast-forwarded to `main` as `ccc2d0c` on 2026-10-06.

## T0012 — Save Question Attempts

### Setup and manual verification

1. Use a non-production Supabase project. Apply `supabase/migrations/202610050001_supabase_foundation.sql` if needed, then run `supabase/migrations/202610050002_question_attempts.sql` in the SQL Editor. Confirm `public.question_attempts` exists, row-level security is enabled, and table privileges are available only to `service_role` (not `PUBLIC`, `anon`, or `authenticated`). Keep the project secret key in `.env.local` as `SUPABASE_SECRET_KEY`; never put it in a `NEXT_PUBLIC_` variable.
2. Start `npm run dev` with `SUPABASE_URL` and `SUPABASE_SECRET_KEY` configured. Select `fixtures/papers/sample-paper.pdf`, extract it, prepare a section guide, generate questions, submit an answer, and wait for grading and the explicit **Feedback and attempt saved** status. Confirm **Saved attempts** shows the paper filename, section title/order, question, answer, score, and timestamp.
3. Reload the page. The learning flow and selected PDF are still local and reset, while **Saved attempts** reloads the same record. Stop and restart the development server, reload again, and confirm the same record remains. Confirm the `attempt_owner` cookie is `HttpOnly`, `SameSite=Strict`, has a five-year expiry, and is not readable through `document.cookie`; do not copy its value into notes or reports.
4. In a separate browser profile, load the app. Confirm it has an empty saved-attempt list and cannot see the first profile's record. Return to the original profile and confirm its record remains. Clearing the original profile's cookie deliberately removes its ability to retrieve those records; there is no account or cross-device recovery in T0012.
5. Exercise a controlled database write failure in the non-production project: temporarily revoke `INSERT` on `public.question_attempts` from `service_role` in SQL Editor, then submit and grade a new answer. Confirm the feedback may render, but the UI explicitly reports that the attempt was **not saved** and offers **Retry saving**. Confirm it does not appear in **Saved attempts**. Restore the grant with `GRANT INSERT ON TABLE public.question_attempts TO service_role`, retry the save, and confirm the status and saved list update. Do not induce this failure by changing or exposing credentials.
6. Confirm a load failure is surfaced by temporarily revoking `SELECT` from `service_role`, then reload. Restore with `GRANT SELECT ON TABLE public.question_attempts TO service_role`; use **Retry loading** and confirm the attempts return.
7. Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0012 verification record

- **Date/environment:** 2026-10-05 (America/Los_Angeles); Node.js 24/npm 11; current branch `codex/t0012-save-attempts`; existing local development server at `http://127.0.0.1:3000`.
- **Access boundary:** Anonymous browser-profile capability in a random, five-year `HttpOnly`, `SameSite=Strict` cookie; only its SHA-256 hash is stored as owner ID. Every server read/write scopes by that owner ID. The table has RLS enabled, browser roles have no table grants, and only server `service_role` can access it. No authentication or profile feature was added.
- **Automated checks:** `npm test` passed all 64 tests; `npm run lint`, `npm run typecheck`, and `git diff --check` passed after the timestamp-offset fix. `npm run build` passed before that narrow schema refinement. Existing npm `http-proxy` and Node module-type notices remain non-failing.
- **Initial live database result:** Before the user applied the T0012 migration, the fixed T0011 database-check returned its sanitized configured-access success, while T0012 `GET /api/attempts` returned HTTP 503 with `ATTEMPTS_UNAVAILABLE`. A valid synthetic T0012 `POST /api/attempts` returned HTTP 503 with `ATTEMPT_SAVE_FAILED` and “Your answer was graded, but the attempt was not saved. Check database setup and retry saving.” The body and headers were inspected separately; the generated capability cookie was not displayed. This confirmed clear API failure reporting, but not a controlled database permission failure.
- **Follow-up after migration:** After the user applied the migration, `/api/attempts` returned HTTP 200. The saved record initially failed client validation because Supabase returned a timestamp with a `+00:00` offset. Updated the timestamp schema to accept offsets and added a regression test. In the open app, **Retry loading** then succeeded: one saved attempt appeared, its section association was displayed, and the load error cleared. The attempt's answer and paper details were not copied into this report. This verifies retrieval after the migration was applied; page reload and app-restart retrieval remain to be checked.
- **Pending human steps:** Complete checklist steps 3–6: verify page reload and app-restart retrieval, check a separate browser profile, and exercise/restore the controlled `INSERT` and `SELECT` grants. Record exact results. The running local server could not be restarted because another Next.js dev server was already active; no existing server was stopped.
- **AI educational quality:** Not evaluated by persistence checks; grading quality remains covered by T0008 and its recorded follow-ups.

## T0010 — Guided Reading Flow

### Manual verification steps

1. Configure `GEMINI_API_KEY` in the ignored `.env.local` file if needed. Start the app, select `fixtures/papers/sample-paper.pdf`, extract it, and choose Introduction.
2. Confirm the flow begins at **PREVIEW**. Generate the section guide. Confirm a valid guide advances to **READING**, the original selected section is opened for reading, and guide evidence is from that source.
3. Start the comprehension checkpoint. Confirm successful question generation advances to **CHECKPOINT**. Answer and grade every question. Confirm feedback stays associated with each answer and the flow reaches **FEEDBACK** only after every question has a current grade.
4. Choose **Review section** and confirm **REVIEW** shows the answers and feedback. Continue to the next section and confirm it starts at **PREVIEW** with no prior section answers or feedback.
5. Complete the final section. Confirm **Finish paper** leads to **NEXT SECTION** with a clear final-section message and no invalid next-section selection.
6. Inject one controlled guide, question-generation, or grading failure. Confirm the stage and existing local answers remain intact, a safe error is shown, and retry succeeds after the failure is removed. Also verify a failed guide request leaves the user in **PREVIEW**, and failed question generation leaves them in **READING**.
7. Inspect the browser console and run the focused flow test, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0010 software verification and educational-quality record

- **Date/environment:** 2026-10-05 (America/Los_Angeles); Node.js 24.21.0 and npm 11.19.0; branch `codex/t0010-guided-reading-flow`, created from clean `main` at `2c77110`.
- **Focused flow checks:** `node --test tests/learning-flow.test.mts` passed all 4 tests for normal stage progression, invalid/out-of-order transitions, answer-edit recovery, and reset.
- **Automated checks:** After the evidence-normalization fix, `npm test` passed all 60 tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed. npm's existing `http-proxy` configuration notice and Node's existing module-type notices were non-failing.
- **Initial browser observation:** The local app loaded in the in-app browser and displayed the landing page. Two attempts to open the PDF chooser (the file input and its visible label) timed out without opening a chooser, so the initial run could not observe the flow.
- **Software correctness:** Pure transition checks pass. The flow uses the existing guide/question/grading routes; failures do not dispatch successful-stage transitions. A valid guide advances Preview to Reading, questions advance Reading to Checkpoint, current grades gate Feedback, and Review controls advancing to another section or the final-paper state. Local session state is reset when changing sections.
- **AI educational quality:** Not assessed. The user-selected Introduction guide displayed and its 10 evidence excerpts matched the selected source; a human review of whether the guide, questions, and feedback are useful and appropriate remains pending. T0009's malformed-output and provider-failure browser retry checks also remain pending.
- **Pending human steps:** Complete the remaining T0010 checks in steps 3–6 with configured provider access. Observe next-section and final-section behavior, and one injected AI failure followed by successful retry. Review the displayed guide's usefulness and source-grounding, then record software behavior separately from AI educational quality.
- **Follow-up after user-reported guide error:** Focused guide, Gemini error, and flow checks passed all 15 tests. Evidence comparison now ignores punctuation/typographic differences while preserving word sequence and handles PDF line-wrap hyphenation. The user-selected Introduction (35,089 extracted characters) generated a valid guide in the open browser and advanced to **READING**. All 10 displayed evidence excerpts matched the selected source under the updated comparison. This verifies the T0010 guide integration for one section; next-section, final-section, and controlled-failure steps above remain pending. Educational quality still needs a human review.

### T0010 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP by the user on 2026-10-05 after reviewing the corrected live guide. Remaining section-advancement, final-section, controlled AI-retry, and educational-quality checks are tracked in F010.
- **Merge:** Fast-forwarded to `main` as `3a7e224` on 2026-10-05.

## T0009 — Section Guide Generation

### Manual verification steps

1. Configure `GEMINI_API_KEY` in the ignored `.env.local` file if needed. Start the app, select `fixtures/papers/sample-paper.pdf`, extract it, and select Introduction.
2. Choose **Prepare reading guide**. Confirm the displayed objective, prerequisite concepts, key ideas, terminology, and reading prompts refer to the selected Introduction. Expand each source-evidence disclosure and verify its quoted text appears in the section. Read the original section from the detected section list; confirm the guide encourages reading it and does not replace it or reveal checkpoint answers.
3. Select Results (or another available section), generate its guide, and repeat the source comparison for all five fields.
4. Exercise malformed or unsupported model output. Confirm the guide is rejected, the source section and question controls remain usable, a safe message appears, and **Retry guide** can generate a valid guide afterward.
5. Exercise a controlled provider failure without exposing a key or raw provider response. Confirm the UI remains usable, displays a safe retry message, and a subsequent retry works after service recovery.
6. Inspect the browser console and run the focused guide checks, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0009 software verification and educational-quality record

- **Date/environment:** 2026-10-05 (America/Los_Angeles); Node.js 24.21.0 and npm 11.19.0; branch `codex/t0009-section-guide` from clean accepted `main` commit `72f036d`.
- **Software checks:** Focused guide parsing and Gemini error-mapping checks passed. `npm test` passed 55 tests; `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check` passed. Existing npm `http-proxy` and Node module-type notices were non-failing.
- **Provider sample attempts:** The standard sample paper was extracted locally and selected sections were sent to the local guide endpoint. Initial Introduction and Results requests returned safe HTTP 502 `GEMINI_INVALID_RESPONSE`; a retry of Introduction returned the same safe error. A direct inspection of one public-sample response found that some model excerpts were paraphrased or contained ellipses and therefore did not match the section verbatim; no API key or provider error details were logged. After tightening the prompt and adding one bounded repair generation for invalid output, subsequent calls could not be verified against the updated code because the already-running development server held the `.next` lock and served stale hot-reload errors. The fresh server exited with “Another next dev server is already running.” One later stale-server request returned 503 `GEMINI_UNAVAILABLE`, and one returned 502 `GEMINI_REQUEST_FAILED`.
- **Browser observations:** The in-app browser opened the running landing page. The browser file chooser did not become available through the automation, so paper selection and guide display could not be observed. Browser console logs from the old server showed stale hot-reload syntax errors during intermediate edits; the final source passes strict type checking and production build.
- **AI educational quality:** Not established. Returned model drafts contained relevant Introduction ideas, but their excerpt citations failed exact-source validation, so none were displayed or counted as accepted guides. Results could not be assessed because its provider request failed.
- **Pending human steps:** Use a freshly restarted local server and follow steps 1–5 above. Confirm validated guides for Introduction and a second section, compare all fields and evidence against the paper, and exercise malformed-output and provider-failure recovery followed by successful retries. Educational quality remains pending until those displayed guides are reviewed.

## T0008 — Structured Answer Grading

### Manual verification steps

1. Configure `GEMINI_API_KEY` in the ignored `.env.local` file if needed. Start the app, select `fixtures/papers/sample-paper.pdf`, extract it, generate questions from Introduction, and choose one question with its rubric available in the generated set.
2. Submit a correct paraphrase, a partial answer, and an answer containing a misconception for that same question. Confirm each result shows score/max score, correct concepts, missing concepts, misconceptions, and feedback. Compare every claim with the question rubric and source section; the grader should credit meaning rather than copied wording.
3. Through the implementation's focused invalid-output path, exercise malformed JSON, missing fields, a negative score, a score greater than the maximum, and a maximum that differs from the rubric length. Confirm the result is rejected, the UI keeps the submitted response, shows a safe retry message, and permits another grading attempt.
4. Exercise a controlled provider failure without exposing a key or raw provider response. Confirm the answer remains available, the UI displays a safe retry message, and retry succeeds after service/configuration is restored.
5. Navigate away and back within the current set; confirm each question retains its own answer and feedback. Edit a graded answer and confirm old feedback is not shown for the edited text. Generate a new set and confirm old local answers and grades do not carry over.
6. Inspect the browser console and run the focused grading checks, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `git diff --check`.

### T0008 software verification and educational-quality record

- **Date/environment:** 2026-10-05 (America/Los_Angeles); Node.js 24.21.0 and npm 11.19.0; branch `codex/t0008-answer-grading`, based on the clean accepted `main` state descending from T0007 merge `4f2a070`.
- **Live model observations:** Sent three answer variants to the local `/api/grade` endpoint with the same original question—“How does the introduction of Data Availability Statements (DAS) function as a mechanism for balancing institutional policy requirements with the professional incentives of researchers?”—the same two criteria (DAS support policy compliance; citation counts provide researchers credit for sharing), and the same Introduction excerpt extracted from the standard PLOS sample.
- **Correct paraphrase:** HTTP 200, score **2/2**. The grader credited the journal compliance role and citation credit as a professional incentive; no concepts were missing and no misconception was reported. Feedback cited the supplied Introduction text.
- **Partial answer:** HTTP 200, score **1/2**. The grader credited the compliance point, named researcher credit through citations as missing, and explained what the answer needed to add.
- **Misconception:** HTTP 200, score **1/2**. The grader credited the answer's recognition of citation counts as an incentive, marked the DAS compliance role missing, and flagged the claim that DAS directly cause more citations as unsupported by the Introduction.
- **Software checks:** `node --test tests/grading.test.mts tests/gemini-errors.test.mts` passed all 10 focused tests; `npm test` passed all 51 tests; focused ESLint and `npm run lint` passed with zero warnings; `npm run typecheck` and `npm run build` passed; `git diff --check` passed. Existing npm `http-proxy` and Node module-type notices were non-failing.
- **Failure recovery checks:** Focused tests rejected malformed JSON, missing fields, negative/out-of-range scores, score above maximum, and a maximum that does not match rubric length. Grading-specific error mapping tests verified that invalid-result, provider outage, and unknown errors use safe grading messages without raw provider details. UI display and retry remain a browser follow-up.
- **Browser/UI limitation:** The in-app browser could not connect to `http://127.0.0.1:3000` although the local endpoint returned HTTP 200 through a direct local request. Therefore the rendered feedback, edited-answer state, invalid-output UI recovery, and provider-failure UI retry were not observed in the browser during this run.
- **Pending manual steps:** Complete steps 1–5 above in a reachable browser. Specifically inject a malformed grading result and a controlled provider failure, observe each safe error and retry, then verify successful retry and per-question answer/grade association.
- **Existing follow-up:** Retest T0007 answer entry, submission, and two-question navigation after its event-lifetime fix. It remains recorded in T0007's verification section and is outside T0008 implementation scope.
- **AI educational quality:** The three live outputs were compared with the same source excerpt and rubric and showed sensible distinctions across paraphrase, partial answer, and misconception. This is a focused three-answer sample, not a broader estimate of grading quality.
- **Question-generation incident during user testing:** The user reported repeated “Gemini is temporarily unavailable” messages. Two consecutive `/api/questions` requests returned HTTP 503 `GEMINI_UNAVAILABLE`, although `/api/internal/gemini-check` returned HTTP 200. Added two bounded retries for provider 5xx responses, with 800 ms and 1,600 ms delays. A subsequent request to the same local endpoint returned HTTP 200 with four validated Introduction questions (one of each type). This narrow follow-up changes the existing T0006 generation path at the user's direct request; it does not change question-generation requirements or add question types.
- **Checks after retry change:** `npm test` passed all 51 tests, `npm run lint`, `npm run typecheck`, and `npm run build` passed. `git diff --check` is run again for the current tree before handoff.

## Acceptance review

Give the planning reviewer the completion report, diff or changed-file list, actual command results, observed manual results, quality evidence where applicable, and unresolved checks. The reviewer evaluates scope and dependencies as well as behavior.

- `ACCEPT`: Criteria and required verification are satisfied.
- `ACCEPT WITH FOLLOW-UP`: Criteria are satisfied; explicitly record nonblocking follow-ups.
- `FIX REQUIRED`: A requirement, scope boundary, or required verification remains unsatisfied. Describe the concrete correction or missing check.

After acceptance and authorized merge, mark the ticket `COMPLETE`, update the merged state snapshot, and prepare the next eligible handoff. A report or passing build alone is not an acceptance decision.
