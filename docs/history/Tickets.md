# MVP Tickets

## Status and review rules

| Status | Meaning |
| --- | --- |
| PLANNED | Defined, but not yet eligible or approved for handoff |
| READY | Dependencies are accepted and merged; eligible for a named handoff |
| IN_PROGRESS | The selected ticket is being implemented |
| BLOCKED | A concrete blocker prevents completion; record it |
| VERIFY | Implementation report is ready for checks, manual verification, and acceptance review |
| COMPLETE | Accepted and merged to `main` |

Normally only one ticket is `IN_PROGRESS`. `READY` does not authorize automatically starting a ticket. A handoff selects exactly one ticket. Dependency IDs below mean accepted and merged tickets, not just implemented branches.

Use `codex/<ticket>-<description>` for implementation branches. Every ticket also permits updating its own status, recording its verification steps/results, and appending discovered issues. It does not permit rewriting other tickets, changing the design, or claiming changes are in the merged state before merge.

All implementation tickets require the ten-part completion report in `AGENTS.md`. Run available checks and document missing checks. Acceptance review records `ACCEPT`, `ACCEPT WITH FOLLOW-UP`, or `FIX REQUIRED` in the review chat or PR. After acceptance and merge, update `Repo_Current_State.md` and promote eligible dependencies to `READY`. T0006 also requires its educational quality review before dependent learning features proceed.

## Archived tickets

Completed tickets T0001–T0018 are in [`docs/archive/Tickets_T0001-T0018.md`](archive/Tickets_T0001-T0018.md). Read an entry there only when a task names it.

| Ticket | Title | Status |
| --- | --- | --- |
| T0001 | Project Skeleton | COMPLETE |
| T0002 | Research Paper Upload UI | COMPLETE |
| T0003 | PDF Text Extraction | COMPLETE |
| T0004 | Paper Section Model | COMPLETE |
| T0005 | OpenAI Integration Foundation | COMPLETE |
| T0006 | Structured Question Generation | COMPLETE |
| T0007 | Question Answer Interface | COMPLETE |
| T0008 | Structured Answer Grading | COMPLETE |
| T0009 | Section Guide Generation | COMPLETE |
| T0010 | Guided Reading Flow | COMPLETE |
| T0011 | Supabase Foundation | COMPLETE |
| T0012 | Save Question Attempts | COMPLETE |
| T0013 | Paper Learning Results | COMPLETE |
| T0014 | Deploy the MVP | COMPLETE |
| T0015 | Separate Landing Page and Learning Dashboard | COMPLETE |
| T0016 | Original-PDF Learning Dashboard | COMPLETE |
| T0017 | Email and Password Login and Sign-Up | COMPLETE |
| T0018 | Require Supabase Login for the Learning Service | COMPLETE |

## Milestone 11 — Pre-invitation service readiness

The owner chose Vercel as the deployment target on 2026-10-13. These five tickets cover the pre-invitation steps: live deployment verification, account-owned saved work, AI usage controls, production email, and paper-data handling. Complete and verify each ticket before inviting pilot users. Creating these tickets does not select an implementation handoff or change the accepted T0014 Cloudflare history. The existing Cloudflare setup remains historical context until a Vercel deployment is verified.

### T0019 — Deploy and Verify on Vercel

- **Status:** COMPLETE — accepted by the owner on 2026-11-04; `main` @ `49f80e7` deployed to Vercel Production, with verification in `docs/Preinvite_Release_Verification.md`.
- **Dependencies:** T0018, accepted and merged to local `main`.
- **Branch:** `codex/t0019-vercel-deployment`
- **Goal:** Deploy the accepted Next.js learning service to Vercel and verify the actual production build and rollback path before it is shared.
- **Allowed areas:** Vercel project/build configuration, deployment-specific environment and callback settings, focused host-compatibility changes if required, `README.md`, `docs/Deployment.md`, and T0019 verification documentation.
- **Do not touch / non-goals:** Attempt ownership, AI prompts or schemas, learning stages, new persistence, provider replacement, user-facing redesign, or deployment to pilot users before the later readiness tickets. Do not rewrite T0014's accepted decision or remove the existing Cloudflare account/project as part of this ticket.
- **Requirements:**
  - Confirm the intended Vercel account/project and production URL; use an existing linked project if one exists, otherwise import `Andrewngn2/research-paper-tutor`. Build the reviewed `main` revision with the standard Next.js build and Node.js 24. Confirm the latest accepted local commits are present on the remote production branch before treating the deployment as current.
  - Configure `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SECRET_KEY` only as server-side Vercel environment variables; configure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the browser build. Scope production and preview values deliberately, redeploy after changes, and verify no privileged value reaches client assets, responses, or logs. Reuse the existing Supabase project; inspect migration and grant state without rerunning an applied migration.
  - Add the exact deployed `/auth/confirm` URL to Supabase's allowlist. Check the configured Vercel function duration against the bounded Gemini requests and retries. Protect preview URLs, document whether the production landing page is public or restricted, and do not assume Vercel project authentication is suitable for ordinary pilot users.
  - Replace the active deployment and rollback instructions with Vercel steps while retaining T0014 as historical evidence. Record the production URL, deployed commit, environment, limitations, and a known-good rollback procedure. Keep Cloudflare-specific tooling only if it remains intentionally supported; otherwise remove it and its dependencies in this ticket after the Vercel path passes, without changing the Cloudflare account.
- **Acceptance criteria:** A Vercel deployment of the reviewed revision serves `/`, enforces login on `/dashboard` and direct learning APIs, completes a sample-paper guide/question/grade/save/reload flow, and returns 404 for development-only checks. Server secrets stay private; expected failures are sanitized. A separate browser profile cannot read the first profile's existing browser-scoped attempts. Preview and production access match the documented mode, and rollback to a known-good deployment is exercised. All applicable lint, type, test, and Next.js build checks pass or unavailable checks are stated.
- **Manual verification:** From the copied Vercel URL, check public/protected routes, Supabase confirmation and sign-in, the full `fixtures/papers/sample-paper.pdf` flow, saved-attempt reload, separate-profile isolation, safe provider/database failures, development-only route 404s, browser console, Vercel function logs without sensitive content, and an exercised rollback. Record actual observations separately from AI educational quality. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`; add only host-specific checks needed by the final configuration.

### T0020 — Make Saved Attempts Account-Owned

- **Status:** COMPLETE — accepted by the owner on 2026-11-04; merged to `main` and running in Vercel Production. Verification and remaining follow-ups are in `docs/Preinvite_Release_Verification.md`; a legacy claim from a browser profile holding a real legacy cookie remains a follow-up.
- **Dependencies:** T0018, accepted and merged to local `main`.
- **Branch:** `codex/t0020-account-owned-attempts`
- **Goal:** Make saved attempts private to the verified Supabase user and retrievable across that user's browser profiles and devices.
- **Allowed areas:** `question_attempts` migration and access controls, server-side attempt ownership and routes, focused saved-results UI/copy, ownership tests, and T0020 verification/setup documentation.
- **Do not touch / non-goals:** AI generation or grading, paper upload/storage, learning stages, recommendation, social features, or general account profiles. Do not let a browser cookie, client-supplied user ID, or email address alone establish account ownership.
- **Requirements:**
  - Define an account-owner field linked to the verified Supabase Auth user, with an index for owner-filtered result queries. Preserve RLS and least-privilege grants; if the server continues using a privileged client, apply explicit verified-user filtering to every account-owned read, insert, and claim. Review and test the database boundary, including direct Data API access.
  - Save new attempts under the server-verified user ID and load only that user's attempts across devices. Make legacy browser-cookie attempts available for a one-time, explicit claim by a signed-in user holding that cookie; never claim them automatically at login. Explain that the legacy cookie proves possession of a browser profile, not which person originally saved the rows, so someone else using that profile could claim unclaimed rows. Once claimed, the rows must be private to that account. Keep unclaimed rows isolated and document their behavior.
  - Update UI copy so it accurately explains account persistence. Do not silently change scores, answer text, paper IDs, or timestamps during a claim.
- **Acceptance criteria:** The same account sees its saved attempt in two fresh browser profiles after reload; a different account in either profile cannot read or modify the account-owned row. Explicit legacy claim requires the matching browser capability and verified user, is safe to retry, and cannot be repeated after another account claimed those rows. The shared-browser legacy risk is disclosed before claim. RLS/grants and owner filters are verified; existing attempt data remains intact.
- **Manual verification:** With two test accounts and two separate profiles, save and reload an attempt, sign in as the same account on the second profile, then switch one profile to the other account and confirm isolation. Exercise explicit legacy claim, retry, missing capability, and controlled database failure. Verify direct unauthorized API/Data API requests cannot reveal rows. Run lint, typecheck, meaningful tests, build, and `git diff --check`; record pending service-backed checks rather than assuming them.

### T0021 — Bound AI Usage and Spending

- **Status:** COMPLETE — accepted by the owner on 2026-11-04; merged to `main` and running in Vercel Production. Verification and remaining follow-ups are in `docs/Preinvite_Release_Verification.md`; production limits account 6/minute and 100/day, project 12/minute and 400/day (Gemini Free tier, see `docs/AI_Usage_Controls.md`).
- **Dependencies:** T0019; T0018 already accepted and merged.
- **Branch:** `codex/t0021-ai-usage-controls`
- **Goal:** Prevent one account or a burst of requests from exhausting the shared Gemini quota or creating uncontrolled cost.
- **Allowed areas:** Server-side limits on `/api/guides`, `/api/questions`, and `/api/grade`; the smallest shared counter/store and migration needed for atomic enforcement; focused error UI, configuration, usage documentation, and tests.
- **Do not touch / non-goals:** Changing prompts, model/provider, grading rubric, question quality criteria, learning stages, a queue/background worker, analytics platform, or broad billing system. Do not rely on per-process memory for a limit that must hold across Vercel instances.
- **Requirements:**
  - Inspect the actual Gemini model, project RPM/TPM/day quotas, and expected pilot use before setting documented per-account burst and daily limits. Enforce those limits atomically before each provider call, including retries, using a shared server-controlled store. Return a safe `429` with retry guidance and no Gemini call when the limit is reached; preserve existing provider-error handling.
  - Keep limit configuration and privileged credentials server-side. Set a Gemini project spending cap and Vercel usage alerts where available, and document who checks them and how to pause access during a cost or quota incident. Avoid recording paper text or answers in usage counters or logs.
- **Acceptance criteria:** Concurrent calls across separate instances cannot exceed a test limit; rejected calls do not reach Gemini; limits are scoped to the verified account and recover after the stated window. Normal sample-paper use remains possible under production values. Actual provider quotas, cost settings, and controlled `429` behavior are recorded, not inferred from a build.
- **Manual verification:** With low temporary thresholds, send concurrent authenticated requests and confirm accepted/rejected counts, `Retry-After` or equivalent guidance, and no provider invocation for rejections; verify another account has an independent allowance. Restore production values, complete a normal section, inspect provider/Vercel usage dashboards, and run lint, typecheck, meaningful tests, build, and `git diff --check`.

### T0022 — Production Signup and Recovery Email

- **Status:** IN_PROGRESS — on 2026-11-17 custom SMTP went live through Resend (`no-reply@mail.hugrpt.com`, domain verified), the Site URL and redirects moved to `hugrpt.vercel.app`, and an owner password recovery completed end to end. Pending: a fresh-address sign-up confirmation, spam placement, a Confirm signup template review, and the rate-limit decision (`docs/verification/T0022.md`).
- **Dependencies:** T0019; T0017 and T0018 already accepted and merged.
- **Branch:** `codex/t0022-production-auth-email`
- **Goal:** Make Supabase confirmation and password-recovery email reliable for pilot accounts on the Vercel domain.
- **Allowed areas:** Existing Supabase Auth email and redirect configuration, sender-domain setup documentation, focused auth callback or copy fixes proven necessary by live tests, and T0022 verification records.
- **Do not touch / non-goals:** Replacing Supabase Auth, adding social login, marketing email, bulk invitation systems, changing attempt ownership, or storing SMTP credentials in the repository.
- **Requirements:** Configure a production-capable SMTP sender and verified sending domain in the existing Supabase project; keep its credentials in the provider settings. Set the Supabase Site URL to the production Vercel origin and confirm the exact confirmation/recovery redirect allowlist, email templates, sender identity, and rate limits are suitable for the intended invitation pace. Keep preview redirects narrowly scoped and avoid broken links caused by using a different browser for a one-time recovery flow.
- **Acceptance criteria:** A fresh external test address receives confirmation and recovery mail, each link completes in the intended browser, sign-in works afterward, and bad/expired links fail safely. Sender authentication and configured email limits are verified; no credential or token appears in repository files or logs. Record deliverability observations and any untested mailbox providers.
- **Manual verification:** On the deployed Vercel domain, sign up with a fresh test address, inspect the delivered confirmation link's host, confirm, sign out/in, request password recovery, reset and sign in with the new password. Test an invalid link, check spam placement and Supabase email/rate-limit events without copying tokens, and run applicable code checks if source changes.

### T0023 — Paper Data Disclosure and Deletion

- **Status:** COMPLETE — accepted by the owner on 2026-11-04; merged to `main` and running in Vercel Production. Verification and remaining follow-ups are in `docs/Preinvite_Release_Verification.md`; saved papers and materials are not covered by attempt deletion (F012), and "delete all" plus a network-trace comparison remain follow-ups.
- **Dependencies:** T0019 and T0020.
- **Branch:** `codex/t0023-paper-data-controls`
- **Goal:** Tell users where paper text and answers go and let an account owner remove saved learning attempts before inviting them to submit papers.
- **Allowed areas:** Focused paper-selection disclosure and privacy/help copy, account-owned attempt deletion route and UI, necessary database grants or migration, focused tests, and T0023 verification documentation.
- **Do not touch / non-goals:** Remote PDF storage, OCR, paper sharing, recommendations, a generalized compliance portal, or claims that the app can delete content already processed by an external provider.
- **Requirements:**
  - Document the actual data path: the PDF remains local in the browser; selected section text and answers are sent to Gemini; attempt records contain question, answer, grade, paper filename and ID, section reference, and timestamp in Supabase. Decide and state which paper categories the pilot accepts. Check the chosen Gemini tier's data-use terms; do not invite confidential or unpublished-paper submissions under terms that are unsuitable for them.
  - Show a concise disclosure before the first AI request, link to a readable data-handling notice, and state that local PDF selection and unfinished work disappear on reload. Define a retention period for saved attempts and a support path for data requests.
  - Let a verified account owner delete an individual saved attempt and all their saved attempts, with clear confirmation and feedback. Enforce owner filtering and least-privilege access server-side/database-side; another account must not delete or enumerate those records. Keep ordinary save/load behavior intact.
- **Acceptance criteria:** A new user sees accurate data-use information before sending text to Gemini; the notice matches observed network/database behavior and provider terms. Owner deletion removes the selected/all attempts from UI and database, remains removed after reload and another-device login, and cannot affect another account. Error and retry states are clear; no promise of provider-side deletion is made without evidence.
- **Manual verification:** Compare the disclosure to an actual browser network trace and saved row shape using a test paper with no sensitive content. In two accounts and two profiles, save attempts, delete one and then all for only the first account, reload both, and confirm isolation and failure handling. Review the selected Gemini tier's current terms, run lint, typecheck, meaningful tests, build, and `git diff --check`, and record software correctness separately from any AI educational-quality judgment.

## Milestone 12 — Saved paper workspaces and reusable learning materials

### T0024 — Save and Resume Paper Work

- **Status:** COMPLETE — accepted by the owner on 2026-11-04; merged to `main` and running in Vercel Production. Verification and remaining follow-ups are in `docs/Preinvite_Release_Verification.md`; optional original-PDF upload/download, simultaneous-tab edits, and a controlled save failure remain follow-ups.
- **User-authorized handoff:** On 2026-10-28, the owner requested implementation of the complete "save work and stop paying for the same output repeatedly" category, including parallel subagent work. Work on `codex/t0024-saved-paper-workspaces`. The branch includes the account-owned attempt changes from T0020 as a prerequisite; this does not mark T0020 accepted or merged to `main`.
- **Dependencies:** T0018 accepted; account-owned attempt handling from T0020 must be present for cross-device saved results. Do not assume T0019–T0023 or the release candidate branch are accepted.
- **Goal:** Let a signed-in user reopen a paper, reuse validated generated guides and question sets without another Gemini call, and resume drafts and reading progress across browsers and devices.
- **Allowed areas:** Account-owned paper/workspace and generated-artifact schema, private optional PDF storage, focused authenticated API routes, dashboard reading UI, recovery and ownership tests, this ticket and its verification/setup documentation. No new provider, framework, generic job system, recommendation, or broad redesign.
- **Requirements:**
  - Derive paper identity from exact extracted text, detect a repeat upload for the same account, and keep a private paper library with reopen and search. Save validated extracted sections; do not rely on a client-supplied paper or section ID for authorization or grounding.
  - Save validated guides and question sets by owner, paper, section content, model, prompt/schema version, and generation configuration. Load an existing artifact without a Gemini call. Regeneration must be explicit, create a new version, and preserve prior versions, questions, rubrics, and completed answers. Avoid reusing a stale artifact for changed source or configuration.
  - Give each generation a request ID. Atomically coordinate identical requests across app instances so double clicks, retries, and simultaneous tabs do not issue duplicate provider calls. Do not silently replay a possibly billed interrupted provider call. Preserve a validated generated result for save retries where feasible, without another provider call.
  - Save each paper's current section, reading stage, question position, PDF page, selected guide/question version, and answer drafts with visible save, failure, and retry states. Resolve simultaneous-tab edits without silently overwriting newer work. Provide owner-scoped local recovery for unsaved drafts if a server save fails.
  - Offer an explicit, private original-PDF upload so the PDF can reopen on another device. Verify ownership on upload and download, bound file size and type, avoid public URLs, and allow saved text/work to be used when the original PDF was not stored. Reflect this new data path and deletion/retention needs in documentation; do not claim current T0023 deletion covers the new data.
  - Validate all requests and stored responses, enforce server-verified user ownership and least-privilege database/storage access, keep secrets server-side, and preserve existing completed-attempt behavior. Existing account-owned attempt work must remain isolated across users.
- **Acceptance criteria:** An unchanged paper and section can be reopened after reload and on a second signed-in device with the same guide and questions and no new Gemini call. Re-uploading the same paper connects to saved work. Draft, stage, question, and PDF-page position survive reload and recover from a failed save. An explicit regeneration creates a selectable new version while old answered questions remain attached to the old version. Concurrent identical requests cause at most one provider operation. A different account cannot list, fetch, generate from, edit, upload to, or download another account's paper or artifacts. The optional original PDF reopens only for its owner. Lint, type checking, meaningful tests, production build, and `git diff --check` pass or unavailability is recorded accurately.
- **Manual verification:** With two accounts and two browser profiles, upload the sample paper, generate a guide and questions, draft an answer, change page/section, reload, and reopen in the second profile. Confirm cached loads create no provider request and explicit regeneration creates a new selectable version. Re-upload the same paper and check duplicate detection. Test simultaneous tabs, rapid double clicks, a controlled save failure/retry, opt-in PDF upload and cross-device viewing, and unauthorized direct API/storage access. Check narrow layout, keyboard navigation, and separate software correctness from guide/question educational quality.

### T0025 — arXiv URL-First Paper Ingestion

- **Status:** COMPLETE — accepted by the owner on 2026-11-04; merged to `main` and running in Vercel Production. Verification and remaining follow-ups are in `docs/Preinvite_Release_Verification.md`; follow-ups F013 (weak PDF-fallback sectioning) and F014 (pdfjs build warning).
- **Branch:** `codex/t0025-arxiv-url-ingestion`
- **User-authorized handoff:** On 2026-11-04, the owner explicitly requested the attached arXiv URL-first refactor and direct implementation. This ticket carries the existing uncommitted T0024 workspace changes as prerequisites without accepting, completing, or expanding T0024.
- **Allowed areas:** arXiv URL validation, official metadata/content retrieval, safe HTML/source conversion and PDF fallback, unified paper provenance, saved-work integration, grounded research-question additions compatible with existing comprehension questions, URL-first dashboard, focused dependencies, tests and documentation.
- **Requirements:** Preserve existing PDF upload and learning flow. Retrieve metadata and try HTML, LaTeX, then PDF; explicitly label abstract-only results. Bound inputs, archives, network requests and retries, coordinate arXiv rate limits, retain version identity, cache valid results, and support cancellation. Keep generation server-side, validate evidence and preserve source references. Preserve existing unfinished work.
- **Acceptance criteria:** Supported modern, legacy and versioned URLs normalize safely; mocked retrieval covers fallback and error paths; the dashboard previews metadata and generates grounded questions from saved normalized sections. Applicable checks pass or blockers are recorded. Attempt one real-paper flow when configuration permits.
- **Manual verification:** See `docs/verification/T0025.md`. No deployment, acceptance, merge, or unrelated ticket implementation is authorized by this handoff.

## Milestone 13 — Beginner learning

### T0026 — Vocabulary-first beginner lessons

- **Status:** COMPLETE — accepted by the owner on 2026-11-05; merged to `main` through PR #1 (merge `5808212`, ticket commit `060a575`, together with the owner-directed learning-page redesign) and running in Vercel Production. Verification and remaining follow-ups are in `docs/verification/T0026.md` and `docs/verification/Learning_UI_Redesign.md`.
- **Branch:** `codex/t0026-beginner-lessons`
- **User-authorized handoff:** 2026-11-05: establish and implement this one ticket from the owner's beginner-experience request. Preserve the accepted UX branch baseline and unrelated `output/` files; no merge or deployment.
- **Allowed areas:** Versioned guide generation and validation, bounded beginner teaching UI, deterministic MCQs, optional writing feedback, existing workspace progress JSON, compatibility tests and this ticket's verification. Existing provider, usage reservations, authentication, ownership and recovery patterns remain authoritative.
- **Requirements:** Teach up to three essential terms before reading, optional additional terms, explicitly labeled background/example help and one easier check. Two evidence-grounded MCQs with feedback for every option, optional one-sentence explanation, help distinct from failed attempts, one bounded recovery, review/skip paths, truthful recap and next step. Persist version-specific assistance and response history; retain legacy artifacts without automatic replacement. Advanced proposals remain optional.
- **Non-goals:** Multi-pass curriculum, recall scheduling, spaced repetition, notifications, mastery analytics, autonomous chat, provider or database architecture changes.
- **Acceptance:** Verify vocabulary-first ordering; exact source evidence and unambiguous supported MCQs; nonpunitive confusion; optional writing completion; assisted/independent distinctions after reload; legacy compatibility; recap; loading/failure/retry states. Test Transformer abstract, substantive and unsuitable sections. Software checks and AI quality are separate; one example is not reliability evidence.
- **Verification:** `docs/verification/T0026.md`. Leave in VERIFY pending review.

### T0027 — Reader questions, side-by-side reading, and a daily usage meter

- **Status:** COMPLETE — accepted by the owner on 2026-11-05; merged to `main` through PR #1 (merge `5808212`, commits `a875f99..75da36b`) and running in Vercel Production, with production AI limits set to account 40/day and 5/minute, and project 450/day and 10/minute. Remaining follow-ups: the browser checks listed as not run and a phone touch test in `docs/verification/T0027.md`, the side-by-side breakpoint decision, and F024–F031.
- **Branch:** `codex/t0027-reader-questions`, started from the committed T0026 work.
- **Design:** `docs/superpowers/specs/2026-11-05-reader-questions-design.md`.
- **User-authorized handoff:** On 2026-11-05 the owner requested a resizable passage, questions about highlighted text, follow-up questions after wrong answers, and a daily AI usage indicator within free-tier limits. No merge or deployment.
- **Allowed areas:** A focused grounded answer capability and `POST /api/ask`; a read-only `GET /api/usage`; optional per-section question history in the existing workspace progress JSON; the split reading layout, the question UI, and the usage meter; local AI limit values; tests and this ticket's verification.
- **Requirements:** Answers quote the section verbatim where they rely on it, label general background as not from the paper, and say so when the section doesn't cover a question. The server loads section text and validates highlighted text. Each question is answered on its own, costs one reserved request, and has bounded input. History keeps the last 20 questions per section and is backward compatible. The usage meter shows the account's remaining daily allowance and the Pacific reset time. The divider is accessible by keyboard, and narrow screens stay stacked.
- **Non-goals:** Multi-turn chat, cross-section or cross-paper questions, highlighting inside PDF pages, per-feature quotas, new providers, new tables, or deployment configuration changes.
- **Acceptance:** Grounded answers with only verbatim quotes. Labeled background. An honest "not in this section". Wrong-answer follow-ups in both the lesson and the checkpoint. The meter updates and the limit-reached state works. History persists after a reload, and older progress still loads. The split view works by pointer and keyboard, at phone and desktop widths, in light and dark mode. Software checks and AI quality are recorded separately.
- **Verification:** `docs/verification/T0027.md`.

## Milestone 14 — Brand

### T0028 — HUGRPT brand logo and name

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Branch:** `codex/t0028-hugrpt-brand`, from `main` at `f7afbdf`.
- **User-authorized handoff:** On 2026-11-05 the owner approved the "First Step" HUGRPT logo (pixel smiley with a stair-step grin beside the HÜGRPT pixel wordmark; Ink `#1B1E3C`, Marigold `#FFB61C`, Paper `#F7F4EC`) and asked for it to replace the current wordmark and for the product to be renamed HUGRPT. Approved source files are in the untracked `output/brand/hugr/final-c/`, which stays uncommitted. No merge or deployment. During implementation the owner directed that headers show only the smiley mark, with the full lockup kept for select places (the landing footer).
- **Allowed areas:** One brand logo component with the approved SVG path data copied verbatim; the landing, login and dashboard header and footer wordmarks; the `.wordmark` CSS; App Router `favicon.ico`, `icon.svg` and `apple-icon.png`; user-visible product name in metadata, accessible names, link text and page copy; tests and this ticket's verification.
- **Requirements:** A `lockup | mark | wordmark` component that uses `currentColor`, is decorative inside a named link and otherwise exposes `role="img"` with `aria-label="HUGRPT"`. The book icon and "research paper tutor" text are replaced everywhere, by the mark in headers and the lockup in the landing footer, and unused icon code is removed. The lockup is 28px tall on desktop and 24px on narrow screens (never under 20px); the mark is never under 16px. The logo keeps its aspect ratio, has at least one mark pixel cell of clear space, and fits beside the nav at 375px. The 16px tab icon is crisp. "Research Paper Tutor" is replaced by "HUGRPT" wherever users see or hear it. The package name, `THEME_STORAGE_KEY` (`"rpt-theme"`), database names, environment variables and API routes do not change.
- **Non-goals:** Palette or theme token changes, layout redesigns, marketing copy beyond the name, a PWA/web manifest, Open Graph or social images, email templates, and new dependencies.
- **Acceptance:** Every header shows the mark and the landing footer shows the lockup, in light, dark and system themes at 375px and desktop widths, crisp and without seams; the favicon shows in the tab; header links are named "HUGRPT home" or "HUGRPT workspace"; no "Research Paper Tutor" remains in `src/`; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0028.md`.

## Milestone 15 — Self-directed learning without a mentor

These tickets come from the owner's product grilling on 2026-11-05/06. Decisions behind them:

- **Learner:** a high school or early undergraduate student on a research exposure program who reads a paper they chose themselves, with no mentor in the loop.
- **Success:** the learner can explain the paper. The four-part synthesis (T0032) and the delayed re-check (T0036) measure it. The owner reads a sample of synthesis answers to check the grader.
- **Constraints:** Gemini free tier; laptops first; adult users; the owner is currently the only user, so no pilot gate applies. The streak, activity tracker, folders and landing scenes stay.
- **Build order:** T0029 → T0037, each on its own `codex/` branch stacked on the previous ticket's branch (T0029 starts from `codex/t0028-hugrpt-brand`). The owner merges when they choose. One ticket is implemented at a time.
- **Not ticketed:** F012 self-service deletion is deferred while the owner is the only user and becomes a blocker before any public signup. T0022 (custom email sender) remains owner configuration.

### T0029 — Section outline: skip, merge and bad-split detection

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q13 (b + d).
- **Branch:** `codex/t0029-section-outline`, from `codex/t0028-hugrpt-brand`.
- **Problem:** Learners bring their own papers. Sectioning can fail (F013: 2 sections for 54k characters), and the arXiv source path adds a "References" section (`src/lib/arxiv-source.ts`), so lessons and daily AI calls can be spent on bibliographies, acknowledgments and appendices.
- **Allowed areas:** A section outline step in the paper workspace before the first lesson; per-section skip and merge-with-neighbour state in the existing workspace progress JSON; deterministic bad-split detection in `src/lib/paper-sections.ts` or a focused helper; section navigation in the learning toolbar and flow honoring skipped sections; tests and this ticket's verification.
- **Requirements:** Show every section with its title and approximate length before the first lesson. Sections titled References, Bibliography, Acknowledgments/Acknowledgements or Appendix (case-insensitive, including numbered variants) start skipped; the learner can include them again. The learner can skip any section and merge a section into its previous neighbour; merges are reversible. Merged sections get a stable derived ID so existing generation caches for unmerged sections stay valid. Skipped sections are excluded from navigation, progress totals and the paper's completion state. Detect a likely bad split (for example fewer than 3 sections for a long paper, or one section holding most of the text) and, for PDF uploads, suggest importing the arXiv link instead. Older saved progress without outline state still loads with every section included.
- **Non-goals:** AI re-sectioning, editing section text, splitting a section, renaming sections, changing extraction.
- **Acceptance:** A paper with References/Appendix shows them skipped by default; skip, include, merge and unmerge persist after reload; skipped sections never appear in lesson navigation or progress; a deliberately bad split shows the warning; legacy progress loads; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0029.md`.

### T0030 — AI-call estimate at import and a higher daily allowance

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q15 (b + c).
- **Branch:** `codex/t0030-usage-estimate`, from the T0029 branch.
- **Problem:** A 12-section paper needs about 70 AI calls against a 40-call account limit, so learners hit "limit reached" mid-paper with no warning.
- **Allowed areas:** A pure estimate helper beside `src/lib/ai-usage-policy.ts`; the section outline from T0029 and the usage meter; `.env.example` recommended values; tests and this ticket's verification.
- **Requirements:** On the section outline, show an estimate for the kept sections only: a range of AI calls (lesson 1–2, questions 1–3 and one grading call per answer per section, plus the synthesis) and the number of days at the account's current daily limit, read from `GET /api/usage`. The estimate updates as sections are skipped or merged and states it is approximate. Change the recommended account daily limit to 60 in `.env.example` and the usage documentation; project limits stay at 450/day and 10/minute.
- **Owner action:** Set `AI_ACCOUNT_DAY_LIMIT=60` in Vercel Production and redeploy. The code must not hard-code the limit.
- **Non-goals:** Per-feature quotas, measuring tokens, changing the reservation logic, pre-generating lessons.
- **Acceptance:** The estimate matches the documented formula in unit tests, updates when sections change, and shows days at the configured limit; missing usage data hides the days figure without breaking the outline; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0030.md`.

### T0031 — Flag wrong or confusing AI content

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first. Branched from `1424301` rather than T0030 so tickets could be built in parallel (owner request).
- **Source decision:** Grilling Q18 (b).
- **Branch:** `codex/t0031-content-flags`, from the T0030 branch.
- **Problem:** Known AI-quality issues (F021 implausible distractors, F024 unlabeled background) have no in-app reporting path, so the owner can't see which items fail.
- **Allowed areas:** One owner-scoped table and migration (RLS on, service role only, following existing patterns); one authenticated API route; a small 👎 control on lesson items, checkpoint questions, grading feedback and reader answers; tests and this ticket's verification.
- **Requirements:** Each flag records the user, paper, section, item kind, a stable item reference (generation version and item index, or attempt ID), a reason (`wrong` or `confusing`) and an optional note up to 500 characters. One flag per user per item, editable. No paper text or answers are copied into the flag. The control is keyboard accessible and confirms the flag was saved. The owner reviews flags in the Supabase dashboard; no admin UI.
- **Non-goals:** Admin or moderation screens, automatic regeneration, notifications, analytics.
- **Acceptance:** Flags save, edit and survive reload; another account can't read or write them; the migration's RLS and grants are verified; the control works by keyboard in light and dark mode; lint, typecheck, tests and build pass.
- **Owner action:** Approve applying the migration to production Supabase.
- **Verification:** `docs/verification/T0031.md`.

### T0032 — Four-part paper synthesis

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q9 (b), Q2 (d) as revised (no mentor) and Q19.
- **Branch:** `codex/t0032-paper-synthesis`, from the T0031 branch.
- **Problem:** Each section ends with a checkpoint, but nothing checks whether the learner understands the paper as a whole. With no mentor, the synthesis is the only judge.
- **Allowed areas:** A focused `generateSynthesisRubric()`/`gradeSynthesis()` capability with Zod-validated output; one authenticated route with existing usage reservations; a synthesis step in the paper workspace; storage in the workspace progress JSON or one owner-scoped table if size requires it; tests and this ticket's verification.
- **Requirements:** Four prompts: what problem the paper addresses, how the authors approach it, the main result, and one limitation or open question. Each answer is graded separately against a rubric grounded in the paper's abstract, introduction and conclusion/discussion text (bounded size), with supporting quotes verified verbatim against the paper; general knowledge is labeled. The step unlocks when every kept section's checkpoint is complete; a "Start synthesis early" action is always available and is recorded. Answers, grades, feedback, timestamps and the early-start flag persist and survive reload. Each grading call reserves usage like existing routes; learner text is wrapped in delimiters in the prompt (see F028).
- **Non-goals:** Delayed re-check (T0036), summary page (T0035), grade challenges (T0033), mentor views or sharing.
- **Acceptance:** Unlocking and early start behave as specified; a correct, a partial and a wrong answer to each prompt are graded distinctly on a test paper; every quoted excerpt matches the paper; loading, failure, limit-reached and retry states work; results persist; software checks and AI quality are recorded separately; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0032.md`.

### T0033 — Challenge a grade

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q22 (b).
- **Branch:** `codex/t0033-grade-challenge`, from the T0032 branch.
- **Problem:** With no mentor, a correct paraphrase marked wrong has no recourse.
- **Allowed areas:** Grading display for checkpoint and synthesis answers; a focused re-grade capability reusing `src/lib/grading.ts` schemas; the grade route or one new route; attempt storage for the challenge (fields or a linked table with migration); tests and this ticket's verification.
- **Requirements:** After grading, show the rubric and the supporting paper text. The learner may challenge each graded answer once, with a short reason (up to 500 characters). The re-grade uses the same rubric and paper text, sees the reason inside delimiters, reserves one AI call, and returns a decision with an explanation. The original and re-graded results are both kept; the re-grade is the score of record. Challenges count toward results normally.
- **Non-goals:** Unlimited challenges, human review queues, changing the original rubric.
- **Acceptance:** Rubric and evidence display; one challenge per answer is enforced server-side; a justified challenge can raise the score and an unjustified one leaves it; both results persist after reload; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0033.md`.

### T0034 — "Before you read" paper orientation

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q21 (b).
- **Branch:** `codex/t0034-before-you-read`, from the T0033 branch.
- **Problem:** Without a mentor, nothing gives the learner the big picture or warns them about missing background before section 1.
- **Allowed areas:** A focused `generatePaperOrientation()` capability with Zod-validated output, cached per paper with the existing generation-cache pattern; one route with usage reservation; an orientation card shown before the first lesson and reachable from the toolbar; tests and this ticket's verification.
- **Requirements:** One AI call per paper produces: the field, the question the paper tries to answer (with a verbatim supporting quote), 3–5 prerequisite concepts each with a short labeled-background explainer, and a difficulty rating (introductory / intermediate / advanced) with a one-sentence reason. Generated from bounded abstract and introduction text. Regenerate only on request.
- **Non-goals:** Paper recommendations, "try these instead" suggestions, external sources.
- **Acceptance:** The card appears before the first lesson, persists, and isn't regenerated on reload; the quote matches the paper; failure and retry states work; AI quality is checked on at least three papers of different difficulty and recorded separately; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0034.md`.

### T0035 — Personal paper summary page

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q20 (b), with Q10 revised for no mentor.
- **Branch:** `codex/t0035-paper-summary`, from the T0034 branch.
- **Allowed areas:** One dashboard page per paper; print styles; a copy-as-Markdown action; read-only use of existing progress, attempts and synthesis data; tests and this ticket's verification.
- **Requirements:** Show the synthesis answers with their grades and feedback, the key terms from every kept section's lesson, weak spots (checkpoint concepts answered incorrectly, using the latest result), and the learner's reader questions with answers. Printing produces a clean page without app chrome. "Copy as Markdown" copies the same content. No AI calls.
- **Non-goals:** Public share links, PDF generation, time-spent statistics.
- **Acceptance:** The page renders for a completed paper and a partially completed one; print preview is clean in light and dark themes; copied Markdown contains every section of the page; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0035.md`.

### T0036 — Delayed synthesis re-check

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first.
- **Source decision:** Grilling Q19 (c) and Q25 (a). The owner explicitly authorized this narrow exception to the "spaced repetition" exclusion below.
- **Branch:** `codex/t0036-delayed-recheck`, from the T0035 branch.
- **Allowed areas:** Re-check state in the workspace progress JSON or the synthesis storage; a prompt on Home and in the paper workspace; reuse of the T0032 grading capability; tests and this ticket's verification.
- **Requirements:** On the learner's first visit at least 3 days after completing a paper's synthesis, offer one re-check: one synthesis prompt asked again without showing the earlier answer, graded the same way, then shown beside the earlier answer and grade. The learner can dismiss or postpone it. Each paper gets at most one re-check. The results page shows the comparison.
- **Open at handoff:** Which prompt to re-ask (proposed: the lowest-scoring part, or the limitation if scores tie) and whether to expire unanswered re-checks after a period.
- **Non-goals:** Email or push reminders, scheduled jobs, repeated review schedules, mastery tracking.
- **Acceptance:** The prompt appears only after 3 days (tested with an injectable clock), never twice for one paper, and survives reload; dismiss and postpone work; the comparison displays; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0036.md`.

### T0037 — Ask about a figure

- **Status:** COMPLETE — accepted by the owner on 2026-11-06; merged to `main` by fast-forward to `5eeb7fa` through `codex/milestone-15-integration`. Not yet pushed or deployed; Production needs the `20261106120000_content_flags.sql` migration and `AI_ACCOUNT_DAY_LIMIT=60` first. Branched from `1424301` rather than stacked on T0036, at the owner's request for parallel work (see `docs/verification/T0037.md`).
- **Source decision:** Grilling Q14 (b).
- **Branch:** `codex/t0037-figure-questions`, from the T0036 branch.
- **Problem:** Extraction drops figures (`\includegraphics` is stripped in `src/lib/arxiv-source.ts`), yet many papers' main results are figures or tables.
- **Allowed areas:** A region-selection mode in `src/components/pdf-viewer.tsx`; a client-side crop to PNG; image input to the reader-question capability (`/api/ask` or one sibling route) with usage reservation; tests and this ticket's verification.
- **Requirements:** On original PDF pages, the learner draws a box, types a question, and gets one grounded answer about the cropped image plus the section text. Images are bounded (dimensions and about 1 MB). The answer distinguishes what it reads from the image, what the section text says (verbatim quotes verified), and labeled background. The question is saved in the section's "Your questions" history with a small thumbnail or page reference.
- **Open at handoff:** arXiv imports prefer HTML and LaTeX sources, which have no original PDF pages, so this feature reaches only papers with PDF pages. Decide whether to also fetch the arXiv PDF for display.
- **Non-goals:** Automatic figure detection, figures in lessons, OCR of whole pages.
- **Acceptance:** Box selection works by pointer and has a keyboard alternative or documented limitation; oversized crops are rejected clearly; answers on at least three real figures are recorded with AI quality separate from software checks; history persists; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0037.md`.

### T0082 — Match verbatim quotes on PDF-extracted text

- **Status:** COMPLETE — accepted by the owner on 2026-11-16; merged to `main` by fast-forward to `1238cad` and deployed to Vercel Production on 2026-11-16 (`d325aaa`). The live check in `docs/verification/T0082.md` passed. Deviation: matching stays case-sensitive (see Requirements).
- **Source:** F032 (`docs/Known_Issues_And_Followups.md`) and "Production deployment" in `docs/verification/Milestone_15_Integration.md`. The ID follows the IDs reserved for Milestone 16 (T0055–T0078) and the beta-readiness proposal (T0079–T0081).
- **Branch:** `codex/t0082-pdf-quote-matching`, from `main`. **Depends on:** nothing.
- **Problem:** On production, "Before you read" (T0034) failed on every try for arXiv `1412.6980`, which came in through the PDF fallback. Each try spent an AI request and returned 502 `GEMINI_INVALID_RESPONSE`.
  - **Reproduction.** A local reproduction with the production excerpt failed 3/3. JSON and Zod passed every time; only the quote check failed.
  - **Cause.** PDF text keeps line-end hyphens (`mo-\nments`) and spaces from pdf.js text runs before punctuation (`Adam ,`). Each one breaks a correctly copied quote, because these matchers only apply NFKC and collapse whitespace:
    - `quoteInTexts` (`src/lib/paper-orientation.ts`);
    - `parseBeginnerLesson` (`src/lib/beginner-lesson.ts`);
    - `keepVerbatimQuotes` (`src/lib/reader-questions.ts`, also used by `src/lib/figure-questions.ts`);
    - `findQuoteSource` (`src/lib/synthesis.ts`);
    - research-proposal filtering (`src/lib/question-generation.ts`).
  - **Existing working pattern.** The T0009 guide matcher (`src/lib/guides.ts` `normalizeEvidence` with the wrapped-hyphen join) accepts the same quote and still rejects a fabricated one.
  - **Effect by feature.** Orientation and beginner lessons reject the whole result. Reader and figure answers, synthesis rubrics and grades, and research proposals silently drop quotes that are in fact present.
- **Allowed areas:**
  - one small shared quote-matching module in `src/lib/`;
  - switching the five matchers above, and the save-time re-checks that call them (`orientationMatchesPaper`, the synthesis rubric source check), to it;
  - unit tests with synthetic text, not copied paper text;
  - this ticket's verification file.
- **Requirements:**
  - **Matching.** Quotes are matched against source text after Unicode NFKC and soft-hyphen removal. Line-wrapped hyphens between letters or digits are tried both joined and kept. Every run of characters that are not letters or digits becomes a single space. Unlike the guide matcher, matching stays case-sensitive, because an accepted T0032 test (`tests/synthesis.test.mts`) requires case-only differences to be rejected and case is not a PDF artefact.
  - **Still rejected.** A quote must still be one contiguous run of the source's words: a reordered, paraphrased or invented quote fails. Each feature's current minimum quote length stays.
  - **Save-time checks.** Generation-time and save-time checks use the same function, so anything accepted at generation is also accepted when progress is saved.
  - **Unchanged.** Stored section text, section IDs and quotes already shown to learners do not change.
  - **Single change.** One matcher replaces the duplicated `normalize` helpers in those files. `guides.ts` may switch to it only if its behavior is unchanged and its tests pass.
- **Non-goals:**
  - cleaning PDF text at extraction time (it changes stored text and the alignment work planned in Milestone 16);
  - fuzzy or edit-distance matching;
  - changes to prompts, schemas, token limits or retry policy;
  - `selectionInSection` (learner-selected text);
  - refunding requests already spent.
- **Acceptance:**
  - **Tests.**
    - Accepted: quotes that cross a line-end hyphen, a space before punctuation, a ligature or a soft hyphen. Case-only differences are still rejected.
    - Rejected: a fabricated quote, a reordered quote, a quote below the minimum length, and a quote whose words exist only in different places.
    - Each of the five matchers gains at least one PDF-style case.
  - **Existing behavior.** Existing orientation, lesson, reader, figure, synthesis and question-generation tests pass unchanged.
  - **Checks.** Lint, typecheck, tests and build pass.
  - **Live check.** After deployment, "Show orientation" on the production Adam workspace (`d71b81b1…`) succeeds within two tries and survives a reload. One PDF-derived beginner lesson also generates, with quote matches recorded in the verification file.
- **Verification:** `docs/verification/T0082.md`.

## Beta readiness (runs before Milestone 16 Phase 1 continues)

From the owner's beta-readiness handoff of 2026-11-16. **Goal:** production runs current `main`, and 2–5 invited adult testers can use HUGRPT safely. No payments yet.

- **Order:** T0079 and T0080 can run in parallel, then T0081, then invite testers. T0079 owns `/data-handling`, and T0080 must not edit it.
- **Milestone 16:** finish the Milestone 16 ticket already in progress up to VERIFY, then hold T0039 and later until T0081 passes.
- **IDs:** T0055–T0078 are reserved for Milestone 16.
- **Owner steps (not ticketed; T0081 needs steps 1–3 done first):**
  1. Choose how testers get accounts: custom SMTP (finishes T0022), or for 2–3 testers, turn off sign-ups and create auto-confirmed users in the Supabase dashboard.
  2. **Done 2026-11-17:** Vercel Deployment Protection was changed from "All Deployments" to "Standard Protection". Checked without a Vercel session: `hugrpt.vercel.app` `/`, `/login` and `/data-handling` return 200; `/dashboard` returns 307 to `/login`; `/api/papers` returns 401; `/api/internal/database-check` returns 404. Preview and branch URLs still return 302 to Vercel sign-in.
  3. **Decided 2026-11-17:**
     - **G2:** stay on Vercel Hobby until the product charges money.
     - **G3:** stay on Gemini's free (unpaid) tier until the product charges money, which overrides the plan's "paid tier before any other user joins".
     - **Consequences of G3:** Gemini's terms (checked 2026-11-17) allow only Paid Services for end users in the EEA, Switzerland and the UK, so **beta testers must be outside those regions**. Free-tier inputs and outputs may be read by human reviewers and used to improve Google's products, so testers must not submit confidential or personal information. `/data-handling` already discloses the free tier and stays accurate.
     - **Done 2026-11-17:** the Milestone 16 plan's G2/G3 wording was amended on the T0038 branch.
  4. Pick 2–5 adult testers and collect their emails.

### T0079 — Delete saved papers (closes F012)

- **Status:** COMPLETE — accepted by the owner on 2026-11-16; merged to `main` (fast-forward to `896b56e`, then the T0080 merge `4e5f318`) and deployed to Vercel Production on 2026-11-16 (`c7fa9c4`). The live signed-in deletion passed; the stored-PDF and two-account checks in `docs/verification/T0079.md` remain follow-ups.
- **Branch:** `codex/t0079-delete-papers`, from `main`.
- **Depends on:** nothing. Can run in parallel with T0080.
- **Problem:** Saved papers, generated materials and stored PDFs cannot be deleted from the app. F012 calls this a hard blocker before anyone else signs up.
- **Allowed areas:**
  - `DELETE` on the existing `src/app/api/papers/[paperId]/route.ts`;
  - server-only deletion in the paper-workspace store and the stored-PDF helper;
  - a confirmation dialog in the paper UI;
  - `/data-handling` copy;
  - tests and this ticket's verification.
- **Requirements:**
  - **Route:** `DELETE /api/papers/[paperId]` behind `requireApiUser`, with an Origin check (reuse `isSameOriginRequest`, as the attempts routes do). Every query filters by the signed-in user's ID. Another user's paper ID returns 404, as other paper routes do.
  - **What it deletes:** the workspace row with its progress and drafts, its generation versions, its folder placement, the stored original PDF in Storage, and that paper's saved attempts.
  - **Current schema:** `paper_generation_versions`, `paper_folder_items` and `content_flags` reference `paper_workspaces` with `on delete cascade`, so they go with the row; confirm this against the migrations. `question_attempts` has a `paper_id` but no foreign key, so delete those attempts explicitly.
  - **UI:** a confirmation dialog that names the paper and says the deletion can't be undone.
  - **Failures:** if the Storage delete fails, report it and allow a safe retry. Never show the paper as deleted while its PDF remains.
  - **Copy:** update `/data-handling` to describe the new deletion.
- **Non-goals:** account deletion, bulk delete.
- **Acceptance:**
  - Tests cover owner filtering (another user's paper ID returns 404) and removal of the Storage object.
  - The paper stays gone after a reload.
  - A production-style two-account check passes.
  - Lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0079.md`.

### T0080 — Invite-only beta access

- **Status:** COMPLETE — accepted by the owner on 2026-11-16; merged to `main` as `4e5f318` and deployed to Vercel Production on 2026-11-16 (`c7fa9c4`), with `BETA_ALLOWED_EMAILS` (Secret, Production) set to the owner's email only. Add testers' emails to it and redeploy; it fails closed when unset. The Vercel Preview check in `docs/verification/T0080.md` remains a follow-up.
- **Branch:** `codex/t0080-invite-only-beta`, from `main`.
- **Depends on:** nothing. Can run in parallel with T0079.
- **Problem:** Signup is open: anyone who reaches `/login` can create an account and spend from the shared project AI allowance.
- **Allowed areas:**
  - the allowlist check in `requireApiUser` (`src/lib/required-auth.ts`) and the dashboard guard;
  - an "invite-only beta" page;
  - login-page copy;
  - a "Send feedback" link;
  - `.env.example`;
  - tests and this ticket's verification.
- **Requirements:**
  - **Allowlist:** a `BETA_ALLOWED_EMAILS` env var, comma-separated and case-insensitive, checked inside `requireApiUser` and the dashboard guard. It fails closed in production when unset. Locally, unset can mean everyone is allowed.
  - **Blocked users:** a signed-in user who isn't on the list gets a 403 from every learning, AI and data API, and sees an "invite-only beta" page.
  - **Login page copy:** says the beta is invite-only and for users 18 or older. Confirm the current age wording in Gemini's API terms.
  - **Feedback link:** a "Send feedback" link from a `BETA_FEEDBACK_URL` env var, for example a form. Don't hard-code an email address.
  - **Boundaries:** don't edit `/data-handling` (T0079 owns it), and don't add a migration.
- **Non-goals:** payments, a waitlist, an admin UI.
- **Acceptance:**
  - Route tests cover allowed, blocked and unset-in-production cases.
  - On a Vercel preview, a listed account works and an unlisted account is blocked.
  - Lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0080.md`.

### T0081 — Beta launch check (verification and docs)

- **Status:** PLANNED
- **Branch:** `codex/t0081-beta-launch-check`, from `main` after T0079 and T0080 merge.
- **Depends on:** T0079, T0080, and owner steps 1–3 above.
- **Allowed areas:**
  - `docs/Beta_Tester_Guide.md`;
  - this ticket's verification;
  - status and follow-up notes in the planning docs.
  - No application code.
- **Requirements:**
  - **Production pass:** with a second, non-owner account on the allowlist, sign in on production and walk the whole flow:
    - import an arXiv paper;
    - get the lesson, questions and grading;
    - ask a question and ask about a figure;
    - flag content, challenge a grade, then delete the paper.

    Also confirm that an unlisted account is blocked, that the usage meter and limits behave, and that the layout works at phone width.
  - **Tester guide:** write `docs/Beta_Tester_Guide.md`. It covers what to try, the 18+ rule, not uploading confidential papers, how to send feedback, and how to ask for data deletion. Per the G3 decision it also states that AI requests use Gemini's free tier (Google may review and use the content), that nothing confidential or personal should be entered, and that the beta is not available in the EEA, Switzerland or the UK.
  - **Record:** write the results to `docs/verification/T0081.md` and end with a go/no-go decision.
- **Non-goals:** code changes, inviting testers (the owner does that after a "go"), payments.
- **Acceptance:**
  - Every step of the production pass is recorded with its result.
  - The tester guide exists.
  - `docs/verification/T0081.md` ends with an explicit go/no-go decision. Any failure is reported, not fixed, under this ticket.
- **Verification:** `docs/verification/T0081.md`.

## Milestone 16 — Research workspace (arXiv Q&A with verified citations)

The architecture, data model, contracts and full ticket cards are in [`docs/proposals/Research_Assistant_Architecture_Plan.md`](proposals/Research_Assistant_Architecture_Plan.md) ("the plan"). Read only the sections a ticket names. On 2026-11-06 the owner accepted the plan's recommended default for every open decision:

- **G0 — Scope:** the research workspace is an *additional* workspace for the same self-directed learner, reachable from a paper. The learning flow is unchanged. Cross-paper features (plan Phase 6) stay excluded until Phase 3 completes.
- **G1 — PDF delivery:** arXiv PDFs are stored privately for processing. Stored copies are served (signed URLs, never public) only for CC BY/BY-SA/BY-NC*/CC0 versions. Other versions load from arXiv if cross-origin loading works (measured in T0039); otherwise the owner decides again with that result.
- **G2 — Hosting:** stay on Supabase Free and Vercel Hobby through Phase 1. Upgrade Supabase when the database passes 350 MB or storage passes 700 MB. **Amended 2026-11-17 by the owner:** stay on Vercel Hobby until the product charges money (this replaces "Vercel Pro before any user other than the owner").
- **G3 — Gemini tier:** free tier, disclosed on `/data-handling`. **Amended 2026-11-17 by the owner:** stay on the free (unpaid) tier until the product charges money, even with beta testers. Testers must be outside the EEA, Switzerland and the UK, and must not submit confidential or personal information (see "Beta readiness" on `main`). Move to the paid tier sooner only if benchmark or ingestion runs exceed the free quota (T0039 measured 100 embedding requests per minute).
- **G4 — Models and providers:** embeddings use `gemini-embedding-2` at 768 dimensions. No second AI provider (for example a reranker) unless plan experiment E4 meets its adoption rule.
- **G5 — Parallel work:** the four lanes in plan §17 may run in parallel on an integration branch, as in Milestone 15. Migrations stay in one lane.
- **G6 — Math rendering:** show LaTeX as code in Phase 1. T0059 decides on KaTeX.
- **G7 — Browser automation:** no Playwright for now; use preview-based manual verification.

**Build order:** T0038 → T0039 → T0040, then lanes per plan §17. Phase 1 ends at T0054's evaluation gate, and later phases (T0055–T0078) are ticketed after that gate; on 2026-11-18 the owner chose to ticket and start Phase 2 before the gate numbers (see "Phase 2" below). Every ticket uses the standard checks (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`). Migration tickets also apply to a disposable Supabase project, run their verification SQL and a down script, and need owner approval before production.

### T0038 — Research-assistant planning decision and scope update

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval.
- **Branch:** `codex/t0038-research-assistant-plan`
- **Allowed areas:** The plan document, this milestone section, the "Future work — Not MVP" list, a scope addendum in `docs/MVP_Technical_Design.md`, and this ticket's verification record.
- **Requirements:** Record G0–G7 as accepted, add T0039–T0054, and amend the exclusions only as the decisions allow.
- **Non-goals:** Any code, dependency, migration or configuration change.
- **Acceptance:** Decisions and tickets are recorded consistently across the plan, this file and the design document. `git diff --check` passes.
- **Verification:** `docs/verification/T0038.md`.

### T0039 — Parser, alignment and text-layer spike

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval.
- **Branch:** `codex/t0039-research-spike`
- **Plan:** §5.5, §5.6, §7.3, §16 (T0039 card).
- **Allowed areas:** Throwaway scripts under `scripts/spikes/research/`, a browser harness page used only in local preview, and `docs/evaluation/T0039-spike.md`. App code must not import any of it.
- **Requirements:** For up to 12 papers, measure:
  1. pdf.js reading order on two-column pages.
  2. That the browser text layer and the server page text map to the same offsets.
  3. A prototype HTML↔PDF alignment coverage.
  4. Equation-number localization.
  5. Element/chunk counts, sizes and parse time.
  6. Cross-origin loading of `arxiv.org/pdf` by pdf.js, and `Range` support on Supabase signed URLs.
  7. The pgvector version available in the Supabase project.
  8. The Gemini embedding batch size and free-tier limits (the owner reads AI Studio).
- **Non-goals:** Production code, migrations, UI.
- **Acceptance:** The report gives a measured value or a stated reason for each question, a go/no-go on the parsing decision (plan ADR-01) and on PDF delivery (G1), and any contract changes.
- **Verification:** `docs/verification/T0039.md`.

### T0040 — Shared research contracts

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0040-research-contracts` · **Depends on:** T0039.
- **Plan:** §5.6, §7.2–7.4, §8.2, §8.4, §16 (T0040 card).
- **Allowed areas:** `src/lib/research/contracts.ts`; `src/lib/anchors/{coords,page-text,normalize}.ts`; fixtures under `fixtures/research/contracts/`; tests.
- **Requirements:** Zod schemas and inferred types for paper references, the canonical document, text and region anchors, evidence packs, answers, citations, ingestion status, stream events, benchmark items and the API error shape. Pure coordinate, page-text and normalization functions.
- **Acceptance:** Tests cover rotations and scales, offset round-trips and ligature/hyphen normalization. Later tickets import these types and define no duplicates. Standard checks pass.

### T0041 — Retrieval benchmark v0

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0041-research-benchmark` · **Depends on:** T0040.
- **Plan:** §12.1–12.2.
- **Allowed areas:** `fixtures/research/benchmark/`, its README with licenses and provenance, and a validation test.
- **Requirements:** About 200 items (at least 100 if starting with 6 papers) across the plan's categories. Gold answers are given as page-text spans. Dev/test split. The owner verifies every item.
- **Acceptance:** Every item validates and its gold spans exist in the fixture page text. Licenses are recorded.

### T0042 — Shared paper identity, private library and source bucket

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0042-research-paper-tables` · **Depends on:** T0040.
- **Plan:** §9.1 (`papers`, `paper_versions`, `source_files`), §9.3 (`library_items`), §9.5, §8.6.
- **Allowed areas:** One migration, the `paper-sources` bucket and its restrictive policy, `src/lib/research/papers-store.ts`, tests and verification.
- **Requirements:** RLS on, service role only. Unique keys on arXiv ID and (paper, version). `authorizePaperScope` returns only versions in the caller's library.
- **Acceptance:** Concurrent inserts converge to one version, and another user's version is not authorized. The migration is verified on a disposable project. Owner review of the schema comes before production.

### T0043 — Ingestion job runner

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0043-ingestion-jobs` · **Depends on:** T0042.
- **Plan:** §5.4, §9.2, ADR-09.
- **Allowed areas:** One migration (jobs, job requests, claim/complete/fail functions), `src/lib/ingestion/jobs.ts`, an HMAC-authenticated internal run route, a daily Vercel cron sweep, tests and verification.
- **Requirements:** Leased idempotent steps with fencing tokens, backoff, dead-lettering and time-budget hand-off via `after()`.
- **Acceptance:** Crash/lease-expiry resume, single winner on concurrent claims, and stale-token rejection are tested. The `after()` hand-off is verified on a Vercel preview.

### T0044 — Paper submission, version resolution and status

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0044-research-submit` · **Depends on:** T0043.
- **Plan:** §5.1–5.2, §10.
- **Allowed areas:** `POST/GET /api/research/papers`, `GET /api/research/papers/[pvId]`, `GET /api/research/ingestions/[id]`; the `resolve` step; extracting the arXiv fetch helpers into `src/lib/ingestion/arxiv-fetch.ts` without changing `/api/arxiv` behavior; per-version license capture; tests.
- **Acceptance:**
  - All URL forms resolve to an arXiv ID plus version.
  - Duplicate and concurrent submissions converge.
  - Another user's job returns 404.
  - `/api/arxiv` tests still pass.

### T0045 — Source download and storage

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0045-research-sources` · **Depends on:** T0044.
- **Plan:** §5.3–5.4.
- **Allowed areas:** `download_pdf`, `download_html` and `store` steps; content-addressed storage; `GET /api/research/papers/[pvId]/pdf` with license-based delivery per G1; tests.
- **Acceptance:** One stored object per hash, reused by a second user. HTML absence is non-fatal. Delivery follows G1.

### T0046 — PDF layer builder

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0046-pdf-layer` · **Depends on:** T0045.
- **Plan:** §5.6 (PDF-only builder), §9.1 (`document_builds`, `document_pages`, `document_elements`, `element_relations`), §11.1 parser controls.
- **Allowed areas:** One migration; `src/lib/document/{pdf-layer,pdf-structure,build-store}.ts`; the `build_pdf` step; tests.
- **Requirements:** Server pdf.js runs with eval disabled and enforced limits. Builds are deterministic, and every element has exact PDF spans. Builds are inserted in one transaction.
- **Acceptance:** The sample paper builds deterministically, malformed PDFs fail cleanly, and the migration is verified.

### T0047 — Chunker and full-text search

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0047-chunker` · **Depends on:** T0046.
- **Plan:** §6.2, §9.1 (`chunk_sets`, `chunks`, `chunk_elements`).
- **Allowed areas:** One migration; `src/lib/retrieval/chunker.ts`; the `chunk` step; tests.
- **Acceptance:** Equations, tables and captions stay intact. Every chunk has provenance, and a chunk set publishes only when provenance is complete. Counts fall within the T0039 estimate ±30%.

### T0048 — Embeddings, index versions and atomic publish

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0048-embeddings-index` · **Depends on:** T0047.
- **Plan:** §6.3, §9.1 (`embedding_spaces`, `index_versions`, `chunk_embeddings`), §5.4 `validate`/`publish`.
- **Allowed areas:**
  - One migration (enables `vector`).
  - A focused `embedText()` beside the Gemini client.
  - A usage-reservation kind for embeddings with its own limits.
  - The `embed`, `validate` and `publish` steps, and tests.
- **Acceptance:** Embedding resumes after partial failure. Nothing publishes with missing vectors. A paper is not askable until publish (plan Scenario 14).

### T0049 — Hybrid retrieval

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0049-retrieval` · **Depends on:** T0048.
- **Plan:** §6.4–6.6, §8.1, §8.6.
- **Allowed areas:** `src/lib/retrieval/{search,fuse,route-query,config}.ts`; SQL search functions; tests.
- **Acceptance:** Search is exact, scoped dense search plus two full-text searches and label lookup, fused with RRF and deduplicated by element. Unauthorized scopes are refused. p95 is under 100 ms at 500 chunks on the disposable project.

### T0050 — Evidence assembly, grounded answers and citation validation

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0050-grounded-answers` · **Depends on:** T0040 (can start with fixture evidence).
- **Plan:** §8.2–8.5.
- **Allowed areas:** `src/lib/retrieval/evidence.ts`, `src/lib/research/{answer,citations}.ts`, tests.
- **Acceptance:**
  - Unknown IDs, non-verbatim quotes, note IDs in paper claims, unauthorized items, and numbers or LaTeX absent from evidence are all rejected or downgraded as specified.
  - At least three live answers are recorded, with AI quality kept separate from software checks.

### T0051 — Conversations and the ask route

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0051-research-conversations` · **Depends on:** T0049, T0050.
- **Plan:** §8.7, §9.3, §10.
- **Allowed areas:** One migration (conversations, messages, citations); store module; conversation and message routes with NDJSON streaming; `src/proxy.ts` matcher entries; tests.
- **Acceptance:**
  - A retry with the same `requestId` makes no second AI call.
  - Another user's conversation returns 404.
  - A paper that isn't ready returns 409.
  - Cancellation is recorded.

### T0052 — Research PDF viewer

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0052-research-viewer` · **Depends on:** T0040.
- **Plan:** §7.1–7.2, §5.3 (hash check).
- **Allowed areas:** `src/components/research/` viewer components, which share the existing pdf.js loader without changing the T0016/T0037 viewer behavior; tests.
- **Requirements:** URL loading with a SHA-256 check, virtualized pages, zoom, rotation, a text layer, overlays, and a `scrollToAnchor` flash highlight.
- **Acceptance:** In the preview, a 30-page paper scrolls smoothly and a citation jump lands correctly at three zoom levels. A 375 px layout is usable.

### T0053 — Research workspace page

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0053-research-workspace` · **Depends on:** T0051, T0052.
- **Plan:** §3.1, §8.4, §10.2.
- **Allowed areas:** One research page behind `RESEARCH_WORKSPACE_ENABLED`; arXiv submit with progress; viewer plus chat panel reusing `split-reader`; block-type rendering; citation chips; "location not found" and insufficient-evidence states; tests.
- **Acceptance:** A real paper goes from submission to a cited answer to a citation jump in the preview (plan Scenarios 1 and 9).

### T0054 — Phase 1 evaluation and gate report

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval.
- **Plan:** §12.3–12.6.
- **Allowed areas:** `scripts/eval/` with an embedding cache, and `docs/evaluation/T0054-baseline.md`.
- **Acceptance:** Retrieval metrics for experiments E1–E3 on dev and test, a generation sample with an owner audit, and a go/no-go against the Phase 1 exit gate (gold-in-pack ≥ 0.75, citation support ≥ 0.85).

### Phase 2 (ticketed 2026-11-18)

**Owner decisions, 2026-11-18:**
- **Start before the gate:** Phase 2 starts before T0054's gate numbers exist. Phase 2 work that a gate result would change (T0057's rebuild rollout and anything in plan Phase 4 that adopts on a measured rule) waits for those numbers.
- **Figures:** no model-written figure descriptions at ingestion. A figure's searchable text is its caption (and, from T0055, any text LaTeXML gives inside the figure). Questions about what a figure shows use the on-demand region question (T0037), whose answer is labeled as coming from the image. If stored descriptions are ever wanted, they are a separate, labeled kind that is never cited as paper evidence.
- **Not adopted:** RAG-Anything, LightRAG, MinerU and Docling as the pipeline. A separate MinerU/Docling/GROBID parsing service stays the deferred fallback for papers without arXiv HTML (plan §5.5), decided only on measured PDF-only results.
- **Tables (recommended default, for T0066):** a row-serialized table chunk keeps each cell as an exact span; repeated header labels and separators are layout, never cited text.

**Order:** T0055 → T0056 → T0057 → T0058. T0059 is independent and may run in parallel (G5).

### T0055 — LaTeXML structure layer

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0055-html-layer` · **Depends on:** T0046.
- **Plan:** §5.5 (parser evaluation), §5.6 ("HTML builder + aligner"), §11.1 parser controls, §16 Phase 2 table.
- **Allowed areas:** `src/lib/document/html-layer.ts` (and a small helper file if needed); contracts changes in `src/lib/research/contracts.ts` only when an HTML element cannot be expressed; trimmed CC BY LaTeXML fixtures under `fixtures/research/html/` with a README recording source, license and SHA-256; tests; `docs/verification/T0055.md`.
- **Do not touch:** migrations, the ingestion steps and pipeline (the layer is not wired in until T0056 can give its elements PDF locations), the PDF builder, the chunker, the viewer, the learning flow's HTML parser (`src/lib/arxiv-parsers.ts`, `src/lib/arxiv-ingestion.ts`).
- **Requirements:** A pure, deterministic function from one LaTeXML HTML document to structural elements: title, abstract, headings with section paths, paragraphs, list items, equations (`latex` from `alttext` byte-for-byte, `label` from `ltx_tag`), tables with cells (`TableAttrs`, header/rowSpan/colSpan) and captions, figures and captions (`FigureAttrs`), footnotes, theorem-like blocks, algorithms, and bibliography entries (`ReferenceAttrs.bibKey`). `htmlRef` from element ids. `refers_to`, `caption_of` and `cites` relations from intra-document anchors. Untrusted input: sanitize, no script execution, enforced size and element limits, clear failure on non-LaTeXML or malformed HTML. Elements carry `source: "html"` and no PDF location until T0056. No figure image analysis.
- **Acceptance:** Fixture HTML from at least three CC BY papers (including one with tables and one equation-heavy) gives deterministic elements; LaTeX is preserved byte-for-byte; every table cell and caption is present; malformed and oversized input fail cleanly; lint, typecheck, tests and build pass.

### T0056 — HTML↔PDF alignment

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0056-align` · **Depends on:** T0055, T0039.
- **Plan:** §5.6 ("HTML builder + aligner", quality gate, "When extraction is imperfect"), §16 Phase 2 table; T0039's prototype aligner in `scripts/spikes/research/measure-pdf.mjs` and its results in `docs/verification/T0039.md`.
- **Allowed areas:** `src/lib/document/align.ts` and a pure combiner (for example `src/lib/document/build-v2.ts`) that turns one PDF structure plus one HTML layer into one element list; contracts changes only if an aligned element cannot be expressed; an alignment fixture or report script under `scripts/` that runs on local cached files; tests; `docs/verification/T0056.md`.
- **Do not touch:** migrations (the `document_elements` columns for `source`, `location_status` and `location_confidence` and `document_builds.quality` already exist), the ingestion steps and pipeline (wiring and the `builder_version` bump are T0057), the HTML layer's element rules except a bug fix, the PDF builder, the chunker, the viewer.
- **Requirements:**
  - Locate each HTML text element in the PDF page text with a monotone cursor: exact normalized substring first, then rare 8-gram anchors chained by longest increasing subsequence and extended to boundaries. A score ≥ 0.9 is `aligned`, 0.6–0.9 `approximate`, lower `unlocated`.
  - Aligned elements get exact `pdfSpans` into the immutable stored page text, and boxes from the PDF lines they cover.
  - Equations get a region between their neighbors' spans, refined by the PDF equation-number line when present (`approximate`). Captions align as text. Figure and table regions are inferred between the caption and neighboring blocks.
  - Build quality: `{textCoverage, alignedParagraphs, locatedEquations, locatedCaptions}`. If `textCoverage < 0.85`, the combined build keeps the PDF-only paragraphs and attaches HTML equations, tables and figures as `unlocated` elements with their LaTeX and cells.
  - Deterministic, no I/O in the library, bounded time and memory per paper.
  - The UI rule stays: nothing below `approximate` draws a box.
- **Acceptance:** text coverage ≥ 0.85 on the benchmark papers with HTML; no element marked `aligned` with confidence < 0.9; a hand check of at least 10 aligned elements, 5 equations and 5 captions per two papers against the PDF; deterministic output; lint, typecheck, tests and build pass.

### T0057 — Build v2 rollout and re-resolution (split 2026-11-20 into T0057a and T0057b)

**Order:** T0057a → T0057b. Both hold the DB lane in turn (plan §17.1); only T0057a adds a migration.

### T0057a — Build v2 wiring and lazy rebuild

- **Status:** PLANNED · **Branch:** `codex/t0057a-build-v2` · **Depends on:** T0056; T0054 gate (GO, 2026-11-20).
- **Plan:** §5.4 step table, §5.6 (HTML builder + aligner, quality gate), §9.1 `document_builds`, §14.4 (lazy rebuilds), §16 Phase 2 row, §17.1.
- **Allowed areas:**
  - One migration: `ingestion_jobs.kind` (`submit` | `rebuild`, default `submit`); `enqueue_rebuild_job()`; `insert_document_build` replaced with an added `p_html_source_id uuid default null` that must be this version's `html` source. `docs/verification/T0057a/{verify,behavior,down}.sql`.
  - `src/lib/ingestion/{build-pdf,chunk,embed,publish,resolve,steps}.ts`, a new `src/lib/ingestion/rebuild.ts`; `src/lib/document/build-store.ts`, a new `src/lib/document/builder-version.ts`.
  - `src/lib/document/html-layer.ts` and `build-v2.ts`: only the inline-math addition below and bug fixes; `align.ts` bug fixes only.
  - `src/lib/research/submission.ts`, `src/app/api/research/papers/[pvId]/route.ts` (the open trigger plus `after()`); the evidence text the answer model receives (`src/lib/research/answer.ts` `evidenceBlock`) only to pass inline LaTeX.
  - `scripts/eval/` (a `--builder doc-v2` option); tests; `.env.example`; `docs/verification/T0057a.md`.
- **Do not touch:** the learning flow, `paper_workspaces`, `src/lib/arxiv-*.ts` (T0058); viewer, workspace and answer-view components; chunker rules and `CHUNKER_VERSION`; `publish_index_version`; the answer prompt rules; stored `messages.answer` and `message_citations` rows; contracts except additive fields with a contract-change note; production.
- **Requirements:**
  - One builder-version source of truth: the target for a version is `doc-v2` when it has an `html` source and `doc-v1` otherwise. `build_pdf`, `chunk`, `embed`, `validate` and `publish` resolve the build through it; the pipeline key carries the target.
  - `build_pdf` with HTML: load the stored HTML and check its SHA-256; run `buildHtmlLayer` within the step deadline (F087), then the PDF layer, then `buildV2`; store a `doc-v2` build with `html_source_id` and the §5.6 quality fields. If the HTML layer fails, store a `doc-v2` build from the doc-v1 elements with the warning `html_unusable:<code>`; non-fatal, never loops.
  - **Inline math keeps its LaTeX** (needed by T0058a and the answer model, F107): doc-v2 text elements carry additive `attrs.inlineMath` spans (UTF-16 offsets into `text` plus `latex` from `alttext`, byte-for-byte). Element `text` stays the PDF-aligned glyph text, so spans, quotes and anchors are unchanged. The evidence given to the answer model includes the inline LaTeX.
  - Lazy rebuild on open: `GET /api/research/papers/{pvId}` enqueues a `kind = 'rebuild'` job at `build_pdf` only when the version is `ready`, its active build is `doc-v1`, an `html` source exists, no job with the doc-v2 pipeline key ever finished, fewer than `REBUILD_MAX_ACTIVE` (1) rebuilds are active, fewer than `REBUILD_MAX_PER_DAY` (10) ran project-wide today, and `RESEARCH_REBUILD_ENABLED=true`. A rebuild job writes no requester row (no user ingestion-limit charge) and runs through `after()`.
  - While a rebuild runs, the old build and index stay active and askable; the switch happens only at publish (compare-and-set). A failed rebuild leaves the paper on doc-v1 with no user-facing error. Embeddings go through the existing quota-aware `embed` step.
  - Old builds are kept (`retired`); old citations keep navigating by their stored `pdf_text` anchors.
  - Deterministic; nothing below `approximate` draws a box (unchanged).
- **Acceptance:**
  - Unit tests: target-version selection; doc-v2 storage with an HTML source; the HTML-failure path; every downstream step finds the doc-v2 build; inline-math spans (offsets, byte-for-byte LaTeX, text unchanged); every refusal reason of the rebuild trigger.
  - Local PostgreSQL (as earlier DB tickets): `verify.sql`, `behavior.sql`, `down.sql` and re-apply. `behavior.sql` covers the enqueue conditions and caps with no request row, a foreign HTML source rejected, publish switching doc-v1 → doc-v2 while retiring and keeping v1, and a cited retired build that cannot be deleted.
  - The T0054 retrieval harness on doc-v2 builds of the six benchmark papers: gold-in-pack ≥ 0.75 and no drop > 0.02 from doc-v1; count HTML/PDF duplicate chunks (F102).
  - Lint, typecheck, tests and build pass.
- **Manual verification (disposable Supabase project only):** apply the migration; on a doc-v1 paper with HTML, ask a question with verified citations; set the flag and open the paper (one rebuild job, still askable); after publish, `active_build_id` is doc-v2, v1 is `retired`, old chips still jump and flash at three zoom levels; a new answer about an equation uses LaTeX evidence; reopening enqueues nothing; a paper without HTML gets no job.

### T0057b — Citation re-resolution across builds

- **Status:** PLANNED · **Branch:** `codex/t0057b-re-resolution` · **Depends on:** T0057a (real doc-v2 builds and stored doc-v1 citations to test against).
- **Plan:** §7.6, §16 Phase 2 row ("no citation regressions after rebuild").
- **Allowed areas:** a new pure `src/lib/document/re-resolve.ts`; a read-only `scripts/research/re-resolution-report.mts`; tests; `docs/verification/T0057b.md`. No migration.
- **Do not touch:** stored `messages.answer` and `message_citations` rows (never rewritten); everything T0057a owns except bug fixes; the viewer.
- **Requirements:** a pure function from a stored citation, the source build's pages and elements and the target build's pages and elements to a result:
  - `same_spans` when the target page text at the anchor's segments equals `anchor.exact` (§7.6 rule 1); new element IDs are the target elements whose `pdfSpans` overlap the segments;
  - `recovered` when the page `text_sha256` changed and §7.6 rule 2 finds a unique best ≥ 0.9 on the page ±1 with the runner-up < 0.7;
  - otherwise `needs_review` with no element IDs. No silent remap: unequal spans never return element IDs.
  - Computed on demand, not persisted.
- **Acceptance:** unit tests for `same_spans`, `recovered` and `needs_review`, including that a span mismatch never returns element IDs; the report on the disposable project classifies every stored citation with zero element IDs for unequal spans; lint, typecheck, tests and build pass.

### T0058 — Learning-flow bridge (split 2026-11-20 into T0058a and T0058b)

**Order:** T0058a → T0058b. **Owner decisions, 2026-11-20:** a lesson import may wait up to 2 minutes for the research build, and the wait must be made clear to the user; build-based sections split at the top two heading levels; figure questions are allowed on arXiv papers of any license (the PDF loads from arXiv when it may not be stored; the crop goes to Gemini and is not stored).

### T0058a — Lesson sections from the canonical build

- **Status:** PLANNED · **Branch:** `codex/t0058a-learning-sections` · **Depends on:** T0057a.
- **Plan:** §5.7, §9.3 (`library_items.workspace_id`), §9.6 (`paper_workspaces.paper_version_id`), §16 Phase 2 table.
- **Allowed areas:** one migration adding `paper_workspaces.paper_version_id` with `docs/verification/T0058a/{down,verify,behavior}.sql`; a pure section mapper and a server import helper under `src/lib/learning-bridge/`; `src/app/api/arxiv/route.ts`; `src/lib/paper-workspaces-store.ts` and `src/lib/paper-workspaces.ts`; a new `extractionMethod` value in `src/lib/research-paper.ts` and its label in `paper-details-panel.tsx`; the arXiv import form and its progress text; tests; `docs/verification/T0058a.md`.
- **Do not touch:** research pipeline internals (step handlers, `jobs.ts`, build and align libraries, the HTML layer, chunker and embeddings: T0055–T0057a); `contracts.ts` except consuming it; existing migrations; PDF uploads; `parseArxivHtml`, `parseArxivSource` and `arxiv-ingestion.ts` except calling them as the fallback; the research workspace UI.
- **Requirements:**
  - **Migration** (changes a production table; owner approval before the production apply): `paper_version_id uuid null references public.paper_versions(id) on delete set null`; a unique partial index on `(user_id, paper_version_id) where paper_version_id is not null`; a column comment. Metadata-only change; RLS and grants unchanged. Down script drops the index and the column; sections, progress and ids are never touched.
  - **Server flag** `LEARNING_BRIDGE_ENABLED`, default off; off means today's import exactly.
  - **Import (flag on):** validate the input; ensure the paper version and library item through `submitPaper`; if there is no ready build of the current target version, run the steps before `chunk` inline with the exported handlers, waiting at most 120 s; read the ready build (not the published one) and map it only if it passes the gate (doc-v2, `quality.textCoverage ≥ 0.85`, at least one body heading, at least 500 body characters); otherwise fall back to today's parser (build not ready, failed, below the gate, no HTML, ingestion limit reached, any research error), still recording `paper_version_id` when known. After the response, `after()` continues the job. Route `maxDuration` 300, overall timeout 270 s.
  - **Clear waiting (owner decision):** before the import starts, the form says that preparing the paper's structure can take up to about 2 minutes; while it runs, a `building` stage shows plain progress text with elapsed time and that it can take up to 2 minutes; if it falls back, the result says the paper was imported with the standard reader. No silent long wait.
  - **Dedupe:** an existing workspace for this `paper_version_id`, or an old import with the same arXiv id and version in its metadata, is returned with `duplicate: true`; a unique-index conflict loads the existing row. Link `library_items.workspace_id` to the new workspace.
  - **Mapping** (pure, deterministic, ordinal order): drop `title` and `author_block`; abstract elements become one "Abstract" section; headings at depth ≤ 2 start a section and deeper headings become a plain line; paragraphs, list items, theorems, algorithms and footnotes use their text with inline math restored as `$…$` LaTeX from T0057a's `attrs.inlineMath`; equations become `\[latex\] (label)`; tables become caption plus ` | `-separated rows; captions become `Figure N: …`; reference entries go to "References", dropping `source='pdf'` duplicates when HTML entries exist (F095); unlocated elements are kept. The result goes through `normalizeResearchPaper` (stable unique ids, plain-symbol titles per F106, back matter skipped by the outline). Store `parser_version = 'arxiv-build-v1'` and `extractionMethod = 'arxiv_build'`.
  - **Old imports unaffected:** no backfill; sections, ids, progress and caches unchanged; `paper_version_id` stays null.
- **Acceptance:** unit tests for the mapper on T0056 combined-build fixtures from three CC BY papers (byte-identical repeat output), the gate and every fallback branch, dedupe against an old import and a version link, and flag off giving today's output; local PostgreSQL `verify.sql`, `behavior.sql` (unknown `paper_version_id` refused; one user cannot link a version twice while two users can; old rows unchanged), down and re-apply; on the disposable project a live import of one HTML paper and one without HTML, each generating, answering and grading a checkpoint and running synthesis; lint, typecheck, tests and build pass.
- **Manual verification:** with the flag on, import an HTML paper (the up-to-2-minute notice shows before and during; sections follow the headings; math renders); re-import it (same workspace); open an old arXiv import (progress unchanged); import a paper without HTML (today's sections, with the fallback note).

### T0058b — Figure questions for arXiv workspaces

- **Status:** PLANNED · **Branch:** `codex/t0058b-arxiv-figures` · **Depends on:** T0058a.
- **Allowed areas:** `src/app/api/papers/[paperId]/pdf/route.ts`; `src/lib/paper-workspaces-store.ts` (the summary's `hasPdf` and `pdfSource`); the saved-paper opening in `paper-upload.tsx`; an attribution and license line in the lesson reader; tests; `docs/verification/T0058b.md`.
- **Do not touch:** `pdf-delivery.ts` license rules (F046 stands); `/api/ask/figure`; the research viewer; migrations.
- **Requirements:** a workspace with `paper_version_id` reports `hasPdf` (`pdf_path` stays null; upload rules unchanged). The PDF route calls `getPaperPdfDelivery`: `stored` redirects (307) to the signed `paper-sources` URL; `arxiv` redirects (307) to `arxiv.org/pdf/<id>vN` (allowed for any license, owner decision); `PDF_NOT_READY` and `PDF_UNAVAILABLE` show the existing PDF error with the region tool off. The reader shows title, authors, the arXiv abs link and the license name. Deleting the workspace never deletes shared source files.
- **Acceptance:** tests for stored, arxiv, not ready and unavailable, and for unchanged upload behavior; on the disposable project one CC BY paper from storage and one arXiv-licensed paper from arXiv each answer a region question labeled as coming from the image; lint, typecheck, tests and build pass.
- **Manual verification:** open each paper, draw a region over a figure, ask, and check in the network tab where the PDF came from.

### T0059 — Math rendering

- **Status:** COMPLETE — accepted by the owner on 2026-11-20 with the open checks listed in `docs/verification/Milestone_16_Integration.md`; merged to `main` by fast-forward through `codex/milestone-16-integration`. Production migration and deployment await separate owner approval. · **Branch:** `codex/t0059-math-rendering` · **Depends on:** T0053.
- **Plan:** §11 (LLM output → frontend row), G6, §16 Phase 2 table.
- **Decision already made:** G6 accepted the plan default: adopt KaTeX with one exact pinned version and safe options (`trust: false`, `strict`, `maxSize`, `maxExpand`, `throwOnError: false` showing the source on failure). KaTeX is the only dependency this ticket may add.
- **Allowed areas:** one math-rendering component and helper under `src/components/` and `src/lib/`; the research workspace message rendering and equation previews that today show LaTeX as code; KaTeX's CSS and fonts; tests; `docs/verification/T0059.md`.
- **Do not touch:** the learning flow's pages, the AI prompts and schemas, retrieval, ingestion, migrations.
- **Requirements:** Render LaTeX the answer or evidence marks as math; everything else stays React text (no `dangerouslySetInnerHTML` of model text outside KaTeX's output). The verbatim LaTeX stays visible on demand (copy or toggle) and to screen readers. A crafted-LaTeX XSS test suite (`\href`, `\url`, `\htmlClass`, `\includegraphics`, macro bombs, huge sizes) passes. Rendering failures fall back to the code display.
- **Acceptance:** No XSS via crafted LaTeX (tests); verbatim LaTeX visible on demand; math renders in the workspace in the local preview with the flag on; lint, typecheck, tests and build pass.

### T0083 — Sidebar paper threads

- **Status:** COMPLETE — accepted by the owner on 2026-11-26 (already merged to `main` as `ebb6d38`). Two browser checks remain pending in `docs/verification/T0083.md` (open a lesson question from the list; drag a paper row into a folder). · **Branch:** `codex/sidebar-paper-threads` · **Depends on:** none (builds on the accepted research workspace and reader questions).
- **Spec and plan:** `docs/superpowers/specs/2026-11-26-sidebar-paper-threads-design.md`.
- **Allowed areas:** `src/lib/paper-threads.ts`, the sidebar and paper-list components and the server code that loads each paper's threads, the research and lesson pages' deep-link handling (`?conversation=`, `?question=`), their tests, `docs/verification/T0083.md`.
- **Do not touch:** migrations, AI prompts and schemas, retrieval, ingestion, grading, the learning flow's stage logic.
- **Requirements:** a per-paper dropdown in the sidebar listing research chats and lesson questions, newest first, with a short preview and "show all"; each row opens its chat or question in place; rows that cannot be opened (skipped or merged-away sections) are shown but not linked.
- **Acceptance:** per the spec; lint, typecheck, tests and build pass.

### T0085 — Research page as an agent harness

- **Status:** COMPLETE — accepted by the owner on 2026-11-26 (already merged to `main` as `d9b4f29`). · **Branch:** `codex/t0085-research-harness` · **Depends on:** none (restyles the accepted research workspace).
- **Owner request (2026-11-26):** "redesign the research page to literally look like an agent harness with the pdf on the side".
- **Allowed areas:** `src/components/research/research-workspace.tsx`, `research-chat.tsx`, `research-answer.tsx`, `research-workspace.module.css`, `pdf-document-viewer.module.css`, `docs/verification/T0085.md`.
- **Do not touch:** the research API, streaming, retrieval, citation verification, answer-view mapping (`answer-view.ts`), the research home page, tests.
- **Requirements:** the paper page is one full-height window: a one-line status bar (paper, readiness, arXiv id, authors), a monospace transcript on the left with the prompt pinned at its foot, the PDF as a file pane on the right. Each tutor turn reads as tool calls (bullet, step, `⎿` result). Step lines come only from real data: the live stream's stages and passages, and the stored answer's own citations. Light mode and the stacked narrow layout keep working; every handler, label and live region stays.
- **Acceptance:** lint, typecheck, tests and build pass; manual checks in `docs/verification/T0085.md`.

### T0086 — Library course page and grid

- **Status:** VERIFY · **Branch:** `codex/t0086-library-course` · **Depends on:** T0083, T0085 (both COMPLETE).
- **Spec and plan:** `docs/superpowers/specs/2026-11-26-library-course-design.md` (§7, ticket 1) and `docs/superpowers/plans/2026-11-26-library-course-ticket-1.md`.
- **Allowed areas:** `src/lib/course.ts`, `src/lib/workspace-routes.ts`, `src/lib/paper-workspaces.ts`, `src/lib/paper-workspaces-store.ts`, `src/lib/paper-threads.ts`, `src/components/course-page.tsx`, `src/components/course-page.module.css`, `src/components/paper-library.tsx`, `src/components/paper-library-sidebar.tsx`, `src/components/paper-upload.tsx`, `src/components/paper-upload.module.css`, `src/components/use-lesson-link.ts`, `src/app/dashboard/papers/[paperId]/units/[sectionId]/page.tsx`, `src/lib/beginner-lesson.ts` (the optional `reachedRecap` progress flag and `finishLesson` only, not the lesson prompt or output schema), their tests under `tests/`, `docs/verification/T0086.md`, `docs/Known_Issues_And_Followups.md` (T0086 follow-ups), and the spec's status and implementation notes.
- **Do not touch:** migrations, AI prompts and schemas, grading logic, `learning-flow.ts` stage logic, the research workspace.
- **Requirements:** per §7 ticket 1 of the spec and the plan's Global Constraints: a course page for each paper and course cards in the Library grid.
- **Acceptance:** per the spec; lint, typecheck, tests and build pass; manual checks in `docs/verification/T0086.md`.

### T0087 — Continuous Library unit learning loop

- **Status:** VERIFY · **Branch:** `codex/t0087-unit-learning-loop` · **Depends on:** T0086 (currently VERIFY; this branch is based on it).
- **Design:** `docs/superpowers/specs/2026-11-26-unit-learning-loop-design.md`. The owner approved one continuous flow and per-unit generation on 2026-11-26.
- **Allowed areas:** beginner lesson schema, generation prompt and UI; unit learning and course components; `course.ts`; related progress, routes, AI call estimate, and tests; this ticket and its verification file.
- **Do not touch:** Research, migrations, authentication, paper extraction, synthesis grading, unrelated roadmap tickets.
- **Requirements:** replace the separate beginner lesson and checkpoint presentation for newly generated units with Background → Vocabulary → Paper → Apply → Feedback. The background is labeled general knowledge, tied to verified paper quotes, and offers a quick check that skips known ideas. Generate content only when a unit starts. Reuse the four paper-grounded graded questions and grade challenges. Preserve saved older guides and progress. Keep navigation open and saved mastery deterministic. The course page presents one selected unit in a focused reading panel with saved Background, Vocabulary, and Paper previews; an unprepared unit explains what appears after starting. A compact chapter rail, mobile picker, and Previous/Next controls reach every unit. Filter by started state or mastery. The Paper test remains accessible from the chapter rail.
- **Acceptance:** meaningful tests, lint, typecheck, build, and manual software and AI-quality checks in `docs/verification/T0087.md`.

### T0088 — Results that show the whole unit loop

- **Status:** VERIFY · **Branch:** `codex/t0087-unit-learning-loop` (committed on the T0087 branch at the owner's direction; it depends on T0087's unit loop and T0086's course summary) · **Depends on:** T0086, T0087.
- **Owner request (2026-11-29):** "redesign Results … dive in with your own take." Results had only listed graded checkpoint answers, so it looked empty while the owner worked through lessons and background checks.
- **Allowed areas:** `src/lib/course.ts` (summary detail), `src/lib/results.ts`, `src/components/results-page.tsx` and its CSS module, the Results wiring in `src/components/paper-upload.tsx`, the shared `CourseProgress` in `src/components/paper-library.tsx`, `src/components/motion/count-up.tsx` (hidden-page fix), their tests, this ticket and `docs/verification/T0088.md`.
- **Do not touch:** migrations, AI prompts and schemas, grading, the unit loop's steps, Research.
- **Requirements:**
  - The server-saved course summary also records, per unit, the title, background check counts (known, learned, to review, not checked) and unit-check counts and share, plus the course's Up next. Older summaries without them still parse.
  - Results shows: an overview (units proficient or better and mastered, unit-check answers graded and average, background ideas understood, papers in progress and not started); a "Review next" list of units with background to revisit or a unit check below 70%; one card per started paper with its mastery bars, Up next, the started units and their status, answer feedback, and the saved answers with delete.
  - It is derived only from the paper list and saved attempts: no AI calls, no extra paper loads, no migration.
- **Acceptance:** meaningful tests, lint, typecheck, build, and manual checks in `docs/verification/T0088.md`.

### T0089 — Figures in lessons

- **Status:** VERIFY · **Branch:** `codex/t0089-lesson-figures` · **Depends on:** T0087.
- **Design:** `docs/superpowers/specs/2026-11-29-lesson-figures-design.md`. The owner picked approach 1 on 2026-11-29: collect a section's figures when its lesson is generated and send the images in the same AI call.
- **Allowed areas:** `src/lib/lesson-figures.ts`, `src/lib/lesson-figure-fetch.ts`, `src/lib/guide-request.ts`, `src/lib/section-outline.ts` (the `learningSectionMembers` extraction), `src/lib/beginner-lesson.ts`, `src/lib/generation-cache-identity.ts`, `src/lib/gemini.ts`, `src/lib/generation-cache-store.ts`, `src/lib/paper-workspaces-store.ts`, `src/components/lesson-figures.tsx` and its CSS module, `src/components/unit-lesson.tsx`, their tests, this ticket and `docs/verification/T0089.md`. A fixture README if one is added.
- **Do not touch:** migrations, content flags, Research, PDF uploads, `parseArxivHtml`.
- **Requirements:**
  - For arXiv papers imported from arXiv's HTML, a unit lesson includes the section's figures: the image (hotlinked from arxiv.org, never stored), its label and caption, and a short model explanation grounded in the paper that saw the image.
  - Only `figure.ltx_figure` counts; tables are excluded and nested panels belong to their parent figure. Image sources must resolve under `https://arxiv.org/html/<versionedId>/`.
  - A figure belongs to a section by its saved title and occurrence, and a section also gets figures its text mentions. A unit shows at most 4 figures.
  - Existing arXiv imports get figures the next time a lesson is generated. Still one AI call per lesson.
  - A figure that fails to load degrades to its caption and never blocks the lesson. Older lessons still parse.
- **Non-goals:** PDF uploads and arXiv LaTeX or PDF fallback imports, tables, figure questions in graded checks, figures in background topics, storing image files, the research workspace.
- **Acceptance:** meaningful tests, lint, typecheck, build, and manual software and AI-quality checks in `docs/verification/T0089.md` (spec §9).

### T0090 — Follow-up fixes F128, F141 and F142

- **Status:** VERIFY · **Branch:** `codex/t0090-followup-fixes` · **Depends on:** T0089 (merged to local `main`).
- **Owner request (2026-11-30):** "fix F142, F141 and F128".
- **Allowed areas:** `src/lib/quote-match.ts`, `src/lib/paper-display.ts`, `src/lib/paper-workspaces-store.ts` (load-time section clean-up; keeping server-written re-grades on save), `src/lib/course.ts` (the F128 helpers), `src/lib/grade-challenge-store.ts` (the challenge context's paper id; summary refresh on server writes), `src/app/api/challenges/route.ts` (writing a finished re-grade into progress), their tests, this card, `docs/verification/T0090.md`, and the follow-up rows in `docs/Known_Issues_And_Followups.md`.
- **Do not touch:** migrations, AI prompts and schemas, the lesson UI, Research.
- **Requirements:**
  - **F142:** quote matching ignores LaTeX formatting commands (`\displaystyle`, `\text`, `\mathrm` and similar), so a quote that only reformats math still matches. Symbol commands (`\alpha`, `\in`) and every word still have to match, and matching stays case-sensitive (T0082).
  - **F141:** arXiv's "Refer to caption" image placeholders, including the repeated ones from multi-panel figures and image tables, are removed from section text when a paper is loaded, so every part of the app sees the same text. The stored text and the importer are unchanged, because a paper's id is a hash of its imported text and changing it would make a re-import create a second copy. A section that would become empty is left as it is.
  - **F128:** when a checkpoint challenge finishes, the challenge route also writes the re-grade onto the saved answer (as `challengedGrade`) through `mutateSavedProgress`, which recomputes `courseSummary`. The Library and Results then reflect it even if the tab closed first. A failure there never fails the challenge. A later save from a stale tab keeps that re-grade unless the answer was re-graded since.
- **Acceptance:** tests, lint, typecheck and build pass; manual checks in `docs/verification/T0090.md`.

### T0091 — SVG figures in lessons

- **Status:** VERIFY · **Branch:** `codex/t0091-svg-figures` · **Depends on:** T0089.
- **Owner request (2026-11-30):** the "Attention Visualizations" unit of Attention Is All You Need showed no pictures. Its Figures 3–5 are SVG drawings that arXiv embeds with `<object type="image/svg+xml" data="…">`, and T0089 only read `<img>`, so those figures were dropped. Vector figures are common on arXiv.
- **Allowed areas:** `src/lib/lesson-figures.ts`, `tests/lesson-figures.test.mts`, this card, `docs/verification/T0091.md`.
- **Do not touch:** the fetch, prompt, lesson schema and UI, which already handle a figure whose image is not sent.
- **Requirements:** figure images come from `img.ltx_graphics` and from `object.ltx_graphics` with an `image/*` (or missing) type, using `data` as the source, with the same arxiv.org/html source check. SVGs are shown with a plain `<img>`, which cannot run scripts. Gemini does not read SVG, so these figures get a caption but no AI explanation; converting them would need a new dependency.
- **Acceptance:** tests, lint, typecheck and build pass; the Attention Visualizations lesson, regenerated, shows Figures 3–5.

## Best-practices audit (2026-11-30)

**Owner request (2026-11-30):** "make sure my repo and website is following all best practices … make sure there are no mistakes", then "Write up tickets on all of the fixes and start working on the fixes".

The audit ran against `main` at `6bd7229` and the live site. It checked lint, typecheck, tests and the build (all passed), `npm audit`, the response headers on hugrpt.com and the modern-web-guidance legacy scan, and included code reviews of security, accessibility/UX and front-end performance. The findings are split into the tickets below. Smaller items that no ticket covers are F144–F150 in `Known_Issues_And_Followups.md`.

The tickets have no functional dependencies on each other. Their branches are stacked in order (each one starts from the one before) so they merge in sequence without lock-file conflicts. Merge them in number order.

| Ticket | Title | Status |
| --- | --- | --- |
| T0092 | Patch the Next.js and Zod security advisories | VERIFY |
| T0093 | Security headers and same-origin API writes | VERIFY |
| T0094 | Remove unused packages and the Cloudflare path | VERIFY |
| T0095 | Easy to run: README, one check command, Dependabot | VERIFY |
| T0096 | Keyboard focus and screen-reader announcements | VERIFY |
| T0097 | Contrast, focus visibility, tap targets and motion control | VERIFY |
| T0098 | Stop and time out lesson and question generation | VERIFY |
| T0099 | Lighter first load: fonts and the landing auth check | VERIFY |
| T0100 | Smoother typing and lighter dashboard views | VERIFY |

### T0092 — Patch the Next.js and Zod security advisories

- **Status:** VERIFY · **Branch:** `codex/t0092-security-upgrades` · **Depends on:** none.
- **Finding:** `npm audit --omit=dev` reports nine advisories for `next@16.3.8`. They include two unauthenticated remote-code-execution bugs: GHSA-2464-fhr4-w9xw (image optimizer with SVG) and GHSA-673q-mjm6-r5xr (`use cache`). It also reports GHSA-mrhx-c7xc-m3w5 (memory exhaustion) for `zod@4.6.5`. `next@16.4.6` and `zod@4.6.7` fix all of them.
- **Allowed areas:** `package.json`, `package-lock.json`, code changes the upgrade itself requires, this card, `docs/verification/T0092.md`, F008 in `Known_Issues_And_Followups.md`.
- **Do not touch:** other packages, apart from what npm resolves for these; React, TypeScript and ESLint major versions; application behaviour.
- **Requirements:** pin `next` and `eslint-config-next` to `16.4.6` and require `zod` `^4.6.7`. `npm audit --omit=dev` then shows no `next` or `zod` advisory.
- **Acceptance:** lint, typecheck, tests and build pass. A local production server serves the landing page, `/login`, and the `/dashboard` → `/login` redirect.
- **Verification:** `docs/verification/T0092.md`.

### T0093 — Security headers and same-origin API writes

- **Status:** VERIFY · **Branch:** `codex/t0093-security-headers` · **Depends on:** none.
- **Finding:**
  - hugrpt.com sends only HSTS, which Vercel adds.
  - Any site can frame `/dashboard`, a clickjacking risk for the delete buttons.
  - Nothing limits `<object>`/`<base>` injection.
  - JSON API writes rely only on `SameSite=Lax` cookies.
  - `src/proxy.ts` misses eight authenticated routes, although `required-auth.ts` says the proxy refreshes them.
  - `arxivId` in saved paper metadata is only length-checked before it is used to build an arxiv.org path.
- **Allowed areas:** `next.config.ts`, `src/proxy.ts`, a small helper under `src/lib/` for the request checks, `src/lib/research-paper.ts` (the `arxivId` schema), their tests, this card, `docs/verification/T0093.md`.
- **Do not touch:** route handlers' business logic, Supabase cookie settings, the ingestion HMAC scheme (F145).
- **Requirements:**
  - Every response carries:
    - `Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`
    - `X-Frame-Options: DENY`
    - `X-Content-Type-Options: nosniff`
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - a `Permissions-Policy` that turns off camera, microphone, geolocation and browsing topics
  - A full `script-src` policy needs per-request nonces, which would make the static pages dynamic. It is F144.
  - Non-GET `/api/*` requests are refused with 403 when `Sec-Fetch-Site` is present and is not `same-origin` or `none`, or, when that header is absent, when `Origin` is present and differs from the request's origin. `/api/internal/*` is exempt, because cron and the signed job hand-off are server-to-server.
  - The proxy matcher covers every `/api/*` route.
  - `arxivId` must match the new-style or old-style arXiv ID pattern already used in `src/lib/arxiv-url.ts`. Older saved metadata that does not match still loads, without the field.
- **Acceptance:** tests for the request check and the `arxivId` schema. Lint, typecheck, tests and build pass. A local production server shows the headers, and a cross-site POST is refused while the app's own POST still works.
- **Verification:** `docs/verification/T0093.md`. Deviation: `isArxivId` is exported from `src/lib/arxiv-url.ts`, which is outside the allowed areas, so the existing patterns are reused rather than copied.

### T0094 — Remove unused packages and the Cloudflare path

- **Status:** VERIFY · **Branch:** `codex/t0094-remove-unused` · **Depends on:** none.
- **Finding:**
  - `three`, `gsap`, `@gsap/react` and `@types/three` are imported nowhere. The landing animations use `animejs`.
  - Production runs on Vercel (`docs/Deployment.md`), but `@opennextjs/cloudflare`, `wrangler`, `open-next.config.ts`, `wrangler.jsonc`, `public/_headers` and three `*:cloudflare` scripts remain. They account for most of the remaining `npm audit` warnings (`body-parser`, `undici`, `sharp`, `glob`).
  - `public/fonts/Outfit-Variable.ttf` and `helvetiker-regular.typeface.json` are not referenced, but they are deployed.
- **Allowed areas:** `package.json`, `package-lock.json`, `open-next.config.ts`, `wrangler.jsonc`, `public/_headers`, the unused files under `public/fonts/` and their licence files, Cloudflare-only `.gitignore` entries, the Cloudflare rows and paragraphs in `README.md` and `docs/Deployment.md`, this card, `docs/verification/T0094.md`.
- **Do not touch:** `animejs`, `cheerio`'s `undici` override, the Cloudflare DNS notes in `docs/Deployment.md` (DNS is still on Cloudflare), historical verification records.
- **Requirements:** remove the packages, files and scripts listed above. Nothing in `src/`, `tests/` or `scripts/` references them afterwards.
- **Acceptance:** lint, typecheck, tests and build pass. `npm audit --omit=dev` is recorded before and after.
- **Verification:** `docs/verification/T0094.md`. Also changed: the `.open-next/**` ignore in `eslint.config.mjs`.

### T0095 — Easy to run: README, one check command, Dependabot

- **Status:** VERIFY · **Branch:** `codex/t0095-dev-workflow` · **Depends on:** none.
- **Finding:**
  - `README.md` is a running log of T0001–T0025 notes. It still describes the first landing page and says the model is OpenAI in places.
  - There is no single command that runs every check.
  - No automated dependency updates exist, which is how T0092's advisories went unnoticed.
  - `npm test` prints a `MODULE_TYPELESS_PACKAGE_JSON` warning on every run.
- **Allowed areas:** `README.md`, a new `docs/archive/README_History.md` for the old README notes, the `scripts` in `package.json`, `.github/dependabot.yml`, `.github/workflows/ci.yml` (only to call the shared command if that keeps the steps readable), this card, `docs/verification/T0095.md`.
- **Do not touch:** application code, other docs' content.
- **Requirements:**
  - `README.md` becomes a short guide: what the app is, prerequisites, first-time setup (env variables by purpose, migrations), daily commands, how to check before merging, how deploys work, and where the docs live. The old README text moves verbatim to `docs/archive/README_History.md`.
  - `npm run check` runs lint, typecheck, tests and the build, and stops at the first failure.
  - Dependabot opens weekly grouped npm updates (minor and patch in one group; security updates separate) and monthly GitHub Actions updates.
  - If `"type": "module"` in `package.json` removes the warning and every check still passes, add it. Otherwise record why not.
- **Acceptance:** `npm run check` passes. A fresh-clone walkthrough of the README is recorded.
- **Verification:** `docs/verification/T0095.md`. CI is unchanged: its four named steps are easier to read in the Actions log than one combined step.

### T0096 — Keyboard focus and screen-reader announcements

- **Status:** VERIFY · **Branch:** `codex/t0096-focus-announcements` · **Depends on:** none.
- **Finding:** UX audit items 1–3, 5, 7, 10 and 14.
- **Allowed areas:** `src/components/paper-library-sidebar.tsx`, `src/components/folder-tree.tsx`, `src/components/auth-form.tsx`, `src/components/reset-password-form.tsx`, `src/components/paper-upload.tsx` (status regions and focus only), `src/components/research/research-chat.tsx` (the IME check only), the CSS modules these use, their tests, this card, `docs/verification/T0096.md`.
- **Do not touch:** AI routes, prompts, saved data shapes, visual design beyond what focus handling needs.
- **Requirements:**
  - The mobile library drawer behaves as a modal:
    - focus moves into it when it opens;
    - the content behind it is `inert`;
    - Escape and the backdrop close it;
    - focus returns to the menu button.
  - Controls that start long operations (import, Prepare lesson, Start questions, answer submit, auth submit) no longer drop keyboard focus to `<body>`. After the request, focus is on the control, or on the result or error.
  - Auth errors are tied to their fields with `aria-invalid` and `aria-describedby`, announced through a live region that stays mounted, and the relevant field is focused.
  - The folder menu returns focus to its trigger after Escape or an action, and rename returns focus to the folder row.
  - Folder rename ignores Enter during IME composition (`isComposing` or `keyCode === 229`). Answer and chat submission get the same `keyCode === 229` check for Safari.
  - Save status and the long-operation status lines are announced through live regions that stay mounted. They are not regions that remount with each message.
- **Acceptance:** tests for any extracted logic. Lint, typecheck, tests and build pass. A keyboard-only walkthrough of each item is recorded in a browser.
- **Verification:** `docs/verification/T0096.md`. Deviations:
  - The IME check is a new `src/lib/ime-enter.ts` with `tests/ime-enter.test.mts`, because the node tests cannot import `.tsx`.
  - `src/components/reader-questions.tsx` gets the one-line `keyCode === 229` check.
  - `src/app/workspace.css` (the auth styles, not a CSS module) gets `[aria-disabled="true"]` beside the `.auth-submit` disabled rules.

### T0097 — Contrast, focus visibility, tap targets and motion control

- **Status:** VERIFY · **Branch:** `codex/t0097-visual-a11y` · **Depends on:** none.
- **Finding:** UX audit items 6, 8, 9 and 13 (heading), plus the live check: "Log in" is 20 px tall and the footer links are 22 px.
- **Allowed areas:** `src/app/workspace.css`, `src/app/landing.css`, `src/app/globals.css`, `src/components/landing-experience.tsx`, `src/components/landing-demo.ts`, `src/components/content-page-layout.tsx`, `src/components/auth-nav.tsx` (markup only), the unit view's heading markup in `src/components/paper-upload.tsx`, this card, `docs/verification/T0097.md`.
- **Do not touch:** the colour palette apart from the field-border token, layout, copy.
- **Requirements:**
  - Form field borders reach at least 3:1 against their background in light and dark themes.
  - Auth inputs keep a visible focus indicator, including in `forced-colors` mode.
  - "Log in" and the footer links are at least 24 px tall.
  - The unit view has exactly one `<h1>`.
  - Each looping landing demo has a keyboard-operable pause/play control. The changing mock DOM is `aria-hidden`, because the `.lp-sr` text already describes it.
- **Acceptance:** contrast ratios computed and recorded. Lint, typecheck, tests and build pass. Visual checks in light, dark and forced-colors modes at phone and desktop width are recorded.
- **Verification:** `docs/verification/T0097.md`. Deviations:
  - The new `--ws-field-border` token is applied in the CSS modules that style fields: `paper-upload`, `reader-questions`, `beginner-lesson`, `content-flag`, `course-page`, `learning-toolbar` and `research/research-workspace` (`.module.css`). Each is a one-token swap, plus hover colours that moved from `--ws-line-strong` to `--ws-text-3` so hover still shows.
  - The four step demos had no `.lp-sr` description, so each gets one (screen-reader only; visible copy unchanged).
  - New tests: `tests/landing-demo.test.mts` (pause/play gate) and `tests/field-contrast.test.mts` (ratios read from `workspace.css`).

### T0098 — Stop and time out lesson and question generation

- **Status:** VERIFY · **Branch:** `codex/t0098-generation-cancel` · **Depends on:** none.
- **Finding:** UX audit item 4. Lesson and question requests in `paper-upload.tsx` have no `AbortSignal` and no client timeout. While they run, most workspace actions are disabled, so a hung call leaves reload as the only way out. Research chat already has a Stop button.
- **Allowed areas:** `src/components/paper-upload.tsx` (the generation request and its status UI), a small helper under `src/lib/` if extracted, its CSS module, their tests, this card, `docs/verification/T0098.md`.
- **Do not touch:** the API routes, AI usage accounting, prompts.
- **Requirements:**
  - Lesson and question generation show a Stop button while running. Stop aborts the request and returns the workspace to its previous state, with a short "Stopped" status.
  - A client timeout (longer than the server's own provider timeout plus retries) aborts the request and shows the existing error with Retry.
  - An aborted request never shows an error toast.
- **Acceptance:** tests for the timeout and abort helper. Lint, typecheck, tests and build pass. Manual Stop and timeout checks are recorded.
- **Verification:** `docs/verification/T0098.md`. The helper is `src/lib/generation-deadline.ts`, tested in `tests/generation-deadline.test.mts`. The client deadlines are 150 s for lessons and 210 s for questions: each route's `maxDuration` plus 30 s. Deviations:
  - Follow-up F153 is recorded in `Known_Issues_And_Followups.md`: Stop doesn't stop the server's AI call, which still counts against the allowance.

### T0099 — Lighter first load: fonts and the landing auth check

- **Status:** VERIFY · **Branch:** `codex/t0099-first-load` · **Depends on:** none.
- **Finding:**
  - Every page preloads seven font files, about 356 KB:
    - Geist as a 169 KB TTF;
    - Pixelify Sans, which is unused;
    - workspace-only Plex Sans and Newsreader italic.
  - The landing and guide pages ship the full Supabase browser client (about 63 KB gzipped) just to choose between "Log in" and "Dashboard" in the nav.
- **Allowed areas:** `src/app/layout.tsx`, `src/app/dashboard/layout.tsx` (font variables only), `public/fonts/` (the Geist file format), `src/components/auth-nav.tsx`, CSS that references removed font variables, this card, `docs/verification/T0099.md`.
- **Do not touch:** typography choices, the landing design, auth flows.
- **Requirements:**
  - Geist is served as woff2.
  - Pixelify Sans is removed.
  - Fonts used only in the workspace are not preloaded on public pages.
  - `AuthNav` loads the Supabase client only after first paint (dynamic `import()` inside its effect and sign-out handler), so it is not in the landing page's initial JavaScript.
  - The rendered pages look the same.
- **Acceptance:** before/after font preload count and landing JS size, from the build or a live measurement, are recorded. Lint, typecheck, tests and build pass. A visual comparison of the landing page, a guide page, `/login` and the dashboard is recorded.
- **Verification:** `docs/verification/T0099.md`. Public pages now preload 4 font files (148 KB) instead of 7 (364 KB), and the landing page's first JavaScript is 213.5 KB gzipped instead of 281.6 KB, without the Supabase chunk. Deviations:
  - Plex Sans is not "workspace-only": `/login` sets its interface in Plex Sans too. It stays in the root layout with `preload: false`, so neither `/login` nor `/dashboard` preloads it now. Each page still downloads it once, from the CSS. Declaring it again with a preload in `dashboard/layout.tsx` made the dashboard download the same 40 KB file twice, under two URLs, so that was dropped.
  - Newsreader italic moved to `dashboard/layout.tsx`, which declares Newsreader again with both styles. The root layout keeps upright Newsreader. Next.js names the family the same in both, and the upright file is shared, so it is downloaded once.
  - New test file `tests/first-load.test.mts`, outside the allowed areas, as the handoff allowed.

### T0100 — Smoother typing and lighter dashboard views

- **Status:** VERIFY · **Branch:** `codex/t0100-typing-dashboard` · **Depends on:** none.
- **Finding:** performance audit items 4–6 and 8:
  - Each keystroke in an answer serialises the whole workspace progress to `localStorage`, twice.
  - The dashboard layout statically loads every view.
  - Typing in research chat re-renders the whole conversation.
  - The PDF viewer re-renders every page on each scroll frame.
- **Allowed areas:** `src/components/use-paper-workspace.ts` (or wherever `keepRecovery` lives), `src/components/paper-upload.tsx` (the answer `onChange` and view imports), `src/components/research/research-chat.tsx`, `src/components/research/pdf-document-viewer.tsx`, their tests, this card, `docs/verification/T0100.md`.
- **Do not touch:** saved data shapes, the server save timing, view designs.
- **Requirements:**
  - The local recovery copy is written at most once per save debounce and is flushed on `visibilitychange`/`pagehide`, so recovery after a crash loses no more than that window.
  - Unchanged stage transitions are skipped.
  - Views not on screen at first (results, profile, activity, synthesis) load with `next/dynamic` and a sized placeholder.
  - The chat composer keeps its own draft state.
  - `PdfDocumentPage` is memoised with stable props, so scrolling re-renders only pages whose visible state changes.
- **Acceptance:** tests for the recovery debounce and flush. Lint, typecheck, tests and build pass. Manual checks of typing, recovery after reload, view switching, chat and PDF scrolling are recorded.
- **Verification:** `docs/verification/T0100.md`.
  - The scheduler and the skip-unchanged helpers are in `src/lib/workspace-updates.ts`, tested in `tests/workspace-updates.test.mts`.
  - 21 key presses in an answer now write the recovery copy 2 times instead of 43.
  - `/dashboard` first-load JavaScript is 345,149 bytes gzipped instead of 346,448.
  - Typing in the research composer re-renders only the composer.
  - A scroll step inside a page re-renders no PDF page, instead of all 7.
  - Deviations:
    - The activity tracker stays static: it is on the `/dashboard` home's first screen, and the profile view that also shows it is split.
    - Synthesis stays static: `paper-recheck.tsx` (on the home) imports `GradeView` from it, so splitting it saves nothing without moving `GradeView`.
    - New files `src/lib/workspace-updates.ts` and `tests/workspace-updates.test.mts`, outside the allowed areas, as the handoff allowed.

### T0101 — Render math in the reading passage

- **Status:** VERIFY · **Branch:** `codex/t0101-passage-math` · **Depends on:** T0059 (KaTeX renderer).
- **Owner report (2026-11-30):** the Attention Is All You Need passage "5.3 Optimizer" shows raw LaTeX (`\beta_{1}=0.9`, `d_{\text{model}}^{-0.5}`, `warmup\_steps`) and stray ` | ` lines around equation (3): "it still has this showing up in the reading section".
- **Root cause:**
  - `parseArxivHtml` replaces each `<math>` with its LaTeX alt text but no delimiters.
  - LaTeXML lays out display equations as tables, whose cells are serialized as ` | ` lines with the number in the last cell.
  - Every reading passage prints `section.content` as plain text. KaTeX rendering (T0059) exists only in the research workspace, and it only handles delimited math.
- **Allowed areas:**
  - a new pure `src/lib/passage-math.ts` and its test;
  - a new passage component under `src/components/` and its CSS module;
  - the passage render sites in `split-reader.tsx`, `unit-lesson.tsx`, `beginner-lesson.tsx` and `grade-challenge.tsx`;
  - the selection-text helpers in `reader-questions.tsx`;
  - this card, `docs/verification/T0101.md`.
- **Do not touch:**
  - stored paper text, the importer, paper ids or quote matching (stored text is hashed into the paper id; see F141);
  - AI prompts;
  - the research workspace renderer, apart from reusing `renderLatex`.
- **Requirements:**
  - **Display equations:** LaTeXML equation rows become display math, with the number shown beside it.
  - **Inline math:** bare LaTeX in prose (a token with a `\command`, `\_`, or `_{`/`^{`) becomes inline math. Delimited math keeps working.
  - **Safe fallback:** whatever KaTeX cannot parse stays exactly as it was, as plain text.
  - **Exact source:** joining every segment's source gives back the stored text exactly.
  - **Data tables:** tables whose cells are not all formulas stay as text.
  - **Lazy loading:** KaTeX loads only when a passage contains math.
  - **Selections:** selecting text in the passage copies the stored source, so "Ask about this" still passes `selectionInSection`.
- **Acceptance:** tests for the segmenter, including the exact 5.3 Optimizer and 3.2.1 text from arXiv 1706.03762v7. `npm run check` passes. A browser check of the passage, equation numbers, a selection-based question's text and both themes is recorded.
- **Verification:** `docs/verification/T0101.md`. Also rendered: the lesson's "Where it appears in the paper" quotes (`term.sourceEvidence`) in `unit-lesson.tsx`, which are passage text too.

### T0102 — Reliable question generation (F156, F157)

- **Status:** VERIFY · **Branch:** `codex/t0102-question-parsing` (from the QA report branch `codex/qa-2026-11-30-generation`) · **Depends on:** none.
- **Owner request (2026-11-30):** "Yes, fix F156 and F157", after the generation QA run (`docs/verification/QA_2026-11-30_Attention_Generation.md`).
- **Allowed areas:**
  - a new `src/lib/latex-escapes.ts`;
  - `src/lib/beginner-lesson.ts` (moving its escape helpers out);
  - `src/lib/question-generation.ts`, `src/lib/questions.ts` (limits and the Gemini schema);
  - `src/lib/grading.ts` (`parseAnswerGrade`);
  - `src/lib/gemini.ts` (`generateSectionQuestions` only);
  - their tests, this card, `docs/verification/T0102.md`, rows F156/F157.
- **Do not touch:**
  - the question prompt's wording, apart from the repair instruction;
  - lesson prompts, routes, AI usage accounting, the UI.
- **Requirements:**
  - **F156:** question, research-question and grade JSON from the model gets the same LaTeX escape repair as lessons. `\f`, `\b` and `\t` read as control characters become `\frac`, `\beta` and `\text` again. A newline or carriage return directly before a LaTeX command name (`\nabla`, `\neq`, `\nu`, `\rho`, `\right`, …) is restored as well. The helpers live in one shared module.
  - **F157:** the item limits are defined once and used by both the Zod schema and the Gemini response schema: exactly 4 questions, 2–6 expected concepts, 2–5 rubric criteria, at most 3 research questions. A question set that still fails validation gets one repair attempt (one more reserved AI call), as lessons do. A second failure returns the existing error.
- **Acceptance:**
  - Tests for the escape repair on questions and grades, the shared limits in both schemas, and the repair prompt.
  - `npm run check` passes.
  - Live replays against Gemini with the new schema are recorded.
- **Verification:** `docs/verification/T0102.md`.

### T0103 — Sturdier lesson and question pipeline (F158, F159, F161, F162)

- **Status:** VERIFY · **Branch:** `codex/t0103-pipeline-robustness` · **Depends on:** T0102.
- **Owner request (2026-11-30):** "fix everything you possibly can right now in a smart way that doesnt conflict with anything else".
- **Allowed areas:**
  - `src/lib/beginner-lesson.ts` (`groundLesson`);
  - `src/lib/generation-cache-store.ts` (the suitability gate);
  - `src/lib/gemini.ts` (logging in the lesson and question catch blocks);
  - `src/lib/paper-display.ts` with its load-time cleanup caller;
  - their tests, this card, `docs/verification/T0103.md`, rows F158/F159/F161/F162.
- **Do not touch:** components, prompts, stored paper text, paper ids, the course outline.
- **Requirements:**
  - **F158:** a vocabulary term that doesn't occur in the section is dropped instead of failing the lesson. The lesson fails only if a suitable lesson is left with no essential term.
  - **F159:** question generation refuses with `422 SECTION_NOT_SUITABLE` before any AI call when:
    - the section is under 80 characters, the same rule as lessons; or
    - the unit's latest saved lesson has `suitable: false`.
  - **F161:**
    - A lesson or question set that fails validation logs `console.warn` with the failing schema paths and messages, or the thrown error's message.
    - No paper text and no model output are logged.
  - **F162:** trailing empty LaTeXML cell lines (` |`) at the end of a section are removed when a paper is loaded, as F141 does, so every part of the app sees the same text. Stored text is unchanged.
- **Acceptance:** tests for each rule. `npm run check` passes.
- **Verification:** `docs/verification/T0103.md`. Deviations: the pure rule `unsuitableSectionReason` lives in `generation-cache.ts` (the store is server-only, so it can't be tested), the summary helper is a new `validation-summary.ts`, and `InvalidQuestionOutputError` in `question-generation.ts` now carries its detail.

### T0104 — Math in lessons, checks and questions (F160)

- **Status:** VERIFY · **Branch:** `codex/t0104-lesson-math` · **Depends on:** T0101, T0102.
- **Allowed areas:**
  - the components that print these model or paper fields as plain text: `unit-lesson.tsx`, `beginner-lesson.tsx`, the checkpoint and research-question parts of `paper-upload.tsx`, `results-page.tsx`, `paper-synthesis.tsx`, `reader-questions.tsx` (answers);
  - their CSS modules;
  - `passage-text.tsx` if a small extension is needed;
  - this card, `docs/verification/T0104.md`.
- **Do not touch:** `src/lib/` (owned by T0103 in parallel), prompts, schemas.
- **Requirements:**
  - Every field that can carry LaTeX renders through `PassageText`. That covers:
    - "Why this paper needs it" quotes;
    - quick-check questions and options, with their explanations and feedback;
    - checkpoint question text, hints and rubrics;
    - research questions, rationales and gaps;
    - grading feedback and concepts;
    - reader answers.
  - Text without math renders exactly as before.
  - Selections inside an answer box are unaffected.
- **Acceptance:** `npm run check` passes. A browser check on existing test data records Positional Encoding Background and the 3.2.1 checkpoint and research question.
- **Verification:** `docs/verification/T0104.md`. Deviation: the checkpoint rubric is printed by `CheckpointRubricEvidence` in `grade-challenge.tsx`, outside the allowed areas, so it (with the synthesis rubric and the re-grade explanation) got the same `PassageText` wraps. Streamed text (grade feedback, reader answers) streams as plain words and renders math once written, since `StreamText` is outside the allowed areas.

### T0105 — Titles and accessibility follow-ups (F150, F151, F152)

- **Status:** VERIFY · **Branch:** `codex/t0105-a11y-followups` · **Depends on:** T0104.
- **Allowed areas:**
  - `paper-upload.tsx` (document title and the remaining `disabled` buttons);
  - `paper-synthesis.tsx`, `grade-challenge.tsx` (status regions);
  - `unit-lesson.tsx` (heading levels);
  - `landing-experience.tsx`, `landing-demo.ts`, `landing.css` (the loop diagram);
  - their CSS modules and tests, this card, `docs/verification/T0105.md`.
- **Do not touch:** `src/lib/` outside `landing-demo.ts`, routes, data.
- **Requirements:**
  - **F150:** the browser tab names the paper and unit, for example "Unit 20: 5.3 Optimizer · Attention Is All You Need | HUGRPT".
  - **F151:**
    - The synthesis and grade-challenge status lines use regions that stay mounted.
    - "New lesson/checkpoint version", Retry and "Load older versions" use `aria-disabled` plus guards, so focus isn't lost while they run.
    - "Opening paper…" and "Loading saved versions…" are announced through regions that stay mounted.
  - **F152:**
    - The landing loop diagram's orbiting dot gets the same pause control as the demos, or stops under reduced motion and after a bounded run.
    - The unit view's headings go `h1` → `h2` with no skipped level.
- **Acceptance:** `npm run check` passes. A keyboard and browser check is recorded.
- **Verification:** `docs/verification/T0105.md`. The loop diagram makes one bounded turn (all motion ends within 5 s) instead of getting a pause button. The title effect also re-applies when Next streams in the route's static title. Heading skips left outside the allowed areas (the reader panel's and figures' `h4`, the checkpoint view's `h3`) are recorded there as follow-ups.

### T0106 — LaTeX escape repair in every model parser

- **Status:** VERIFY · **Branch:** `codex/t0106-latex-all-parsers` · **Depends on:** T0102, T0103.
- **Finding (2026-11-30):**
  - F156's cause (`JSON.parse` turning a single-backslash `\frac`, `\beta` or `\text` into control characters) also applies to five more parsers of model JSON: reader answers, figure answers, grade challenges, paper orientation and synthesis rubrics and grades.
  - Research answers already reject broken LaTeX on purpose (`hasBrokenLatex`, which triggers their repair path), so they are left alone.
- **Allowed areas:**
  - `src/lib/reader-questions.ts`, `figure-questions.ts`, `grade-challenge.ts`, `paper-orientation.ts`, `synthesis.ts` (their JSON parse line only);
  - their test files, this card, `docs/verification/T0106.md`.
- **Requirements:** each parser runs the parsed model JSON through `restoreUnescapedLatex` from `latex-escapes.ts` before its schema.
- **Acceptance:** one test per parser with a single-backslash `\frac`. `npm run check` passes.
- **Verification:** `docs/verification/T0106.md`.

### T0107 — No pointless Retry, lighter dashboard (F163, F155)

- **Status:** VERIFY · **Branch:** `codex/fixes-2026-11-30-integration` (after T0104/T0105 were combined, since it edits `paper-upload.tsx`) · **Depends on:** T0103, T0105.
- **Allowed areas:** `src/components/paper-upload.tsx`, this card, `docs/verification/T0107.md`, rows F155/F163.
- **Requirements:**
  - **F163:** when a lesson or checkpoint request is refused with `SECTION_NOT_SUITABLE`, the message shows with no Retry button.
  - **F155 (part):** the Supabase browser client loads only when a PDF is saved, so it is not in the dashboard's first JavaScript.
- **Verification:** `docs/verification/T0107.md`.

### T0108 — Say why a figure goes unexplained, accept labelled caption quotes (F164)

- **Status:** VERIFY · **Branch:** `codex/t0108-figure-note-diagnostics` · **Depends on:** T0107 (on `main`).
- **Allowed areas:** `src/lib/beginner-lesson.ts`, `src/lib/lesson-figure-fetch.ts`, `src/lib/gemini.ts`, `tests/beginner-lesson.test.mts`, `tests/lesson-figure-fetch.test.mts`, this card, `docs/verification/T0108.md`, row F164.
- **Requirements:**
  - Each lesson figure gets an outcome (explained, no image, no note, invalid note, quote not found). The server logs the figure ids and outcomes of any figure left unexplained, with no paper text or model output.
  - A skipped figure image is logged with its figure id and reason only.
  - A figure note's quote also counts when it matches the caption as the paper prints it ("Figure 2: …").
- **Verification:** `docs/verification/T0108.md`.

### T0109 — Workspace headings start at h2 (F152 rest)

- **Status:** VERIFY · **Branch:** `codex/t0109-heading-levels` · **Depends on:** T0108 (stacked).
- **Allowed areas:** `paper-upload.tsx`, `paper-synthesis.tsx`, `paper-recheck.tsx`, `grade-challenge.tsx`, `reader-questions.tsx`, `lesson-figures.tsx` and their CSS modules (heading selectors only), this card, `docs/verification/T0109.md`, row F152.
- **Requirements:**
  - Every heading in the unit workspace's main column moves up one level, so the page reads h1 → h2 → h3 with no skips. This covers the start cards, checkpoint feedback, research questions, synthesis, re-check, grade challenge, the reader panel and figures.
  - The section title under "Original paper" (already h2 → h3) stays h3.
  - No visual change: each heading keeps its computed font, weight, line height, margins, colour and size. An h4 that relied on browser-default margins gets the same margins explicitly.
- **Verification:** `docs/verification/T0109.md`.

### T0110 — No layout jump on narrow screens (F155 rest)

- **Status:** VERIFY · **Branch:** `codex/t0110-dashboard-weight-cls` · **Depends on:** T0109 (stacked).
- **Allowed areas:** `src/components/paper-upload.module.css` (the narrow-width layout rule), this card, `docs/verification/T0110.md`, row F155.
- **Requirements:**
  - At 860 px and below, the dashboard grid's rows pack at the top, so `<main>` starts right under the mobile bar and doesn't move as content loads.
  - Desktop layout is unchanged.
  - The F155 `GradeView` split is measured and recorded, and made only if it reduces the first load meaningfully.
- **Verification:** `docs/verification/T0110.md`.

### T0111 — Stop says what happens next (F153)

- **Status:** VERIFY · **Branch:** `codex/t0111-stop-wording` · **Depends on:** T0110 (on `main`).
- **Decision:** Stop keeps ending only the browser's wait, as the owner delegated ("go with your best judgement"). Cancelling the provider call would not refund it and would throw the result away.
- **Allowed areas:** `src/lib/generation-deadline.ts`, `src/components/paper-upload.tsx` (the stopped state and its message), `tests/generation-deadline.test.mts`, this card, `docs/verification/T0111.md`, row F153.
- **Requirements:**
  - After Stop, a visible note (and the status region) says the work may still finish and already counts toward the allowance.
  - It also says how to get the result. A first lesson or checkpoint: press the same button again, at no cost. A new version: it appears in the saved versions when the unit is reopened.
- **Verification:** `docs/verification/T0111.md`.

### T0112 — Selects that open something apply a confirmed choice (F147)

- **Status:** VERIFY · **Branch:** `codex/t0112-select-confirm` · **Depends on:** T0111 (stacked).
- **Allowed areas:** new `src/lib/select-commit.ts`, `src/components/use-committed-select.ts` and `tests/select-commit.test.mts`; the section select (`learning-toolbar.tsx`), the saved-version selects (`paper-upload.tsx`), the course unit picker (`course-page.tsx`) and the conversation select (`research/research-chat.tsx`); this card, `docs/verification/T0112.md`, row F147.
- **Requirements:**
  - A change within 150 ms of an arrow, Home, End or Page key is a keyboard step: the select shows it, and it applies on Enter or when focus leaves. Escape restores the applied value.
  - Any other change (a pointer, or a choice in the Mac popup) applies at once.
  - No other behaviour changes. The course filter select keeps acting on change, because filtering a list is not a change of context.
- **Verification:** `docs/verification/T0112.md`.

### T0113 — A short front matter starts skipped

- **Status:** VERIFY · **Branch:** `codex/t0113-front-matter` · **Depends on:** T0112 (stacked).
- **Decision:** the owner delegated it ("go with your best judgement"). A licence notice or title page before the first heading is skipped by default, as back matter already is, and the learner can include it again from Outline.
- **Allowed areas:** `src/lib/section-outline.ts` (`defaultSectionOutline`), `tests/section-outline.test.mts`, this card, `docs/verification/T0113.md`, row F159.
- **Requirements:**
  - A new paper's outline skips "Front matter" when it is under 400 characters, doesn't mention an abstract, and something else is left to learn.
  - Saved outlines are unchanged.
- **Verification:** `docs/verification/T0113.md`.

### T0114 — Public pages size text in rem (F148)

- **Status:** VERIFY · **Branch:** `codex/t0114-rem-type` · **Depends on:** T0113 (stacked). Unblocked: the owner ended the `ui/complete-redesign` work, which also edited these files.
- **Allowed areas:** `font-size` declarations in `src/app/landing.css` and `src/app/globals.css`, this card, `docs/verification/T0114.md`, row F148.
- **Requirements:**
  - Every px `font-size` (including inside `clamp()`) becomes rem at px ÷ 16, so the pages look identical at the default 16 px and follow a reader's larger default font size.
  - No other declaration changes.
- **Verification:** `docs/verification/T0114.md`.

### T0115 — Measure the grid-column transitions before replacing them (F149)

- **Status:** VERIFY · **Branch:** `codex/t0115-no-grid-animation` (docs only) · **Depends on:** T0114 (stacked).
- **Decision:** the owner delegated it. Keep the sidebar and split-reader transitions, because they measured smooth on the heaviest workspace page and Reduce Motion already turns them off.
  - A view transition (the Modern Web Guidance recommendation for layout changes) was considered and not used. It snapshots the whole page, pauses the workspace's other animations while it runs, and would stretch tall text panes during the morph.
  - Revisit only if a slower device shows dropped frames.
- **Allowed areas:** this card, `docs/verification/T0115.md`, row F149.
- **Verification:** `docs/verification/T0115.md`.

### T0116 — Pages preload only the fonts they set (F154)

- **Status:** VERIFY · **Branch:** `codex/t0116-font-preloads` · **Depends on:** T0115 (stacked).
- **Allowed areas:** `src/app/layout.tsx`, new `src/app/fonts/{newsreader,plex-sans,plex-mono}.ts`, `src/app/page.tsx`, `src/app/login/page.tsx`, `src/app/dashboard/layout.tsx` (font declarations and their variable classes only), `tests/first-load.test.mts`, this card, `docs/verification/T0116.md`, row F154.
- **Requirements:**
  - The root layout declares only Geist.
  - Newsreader, Plex Sans and Plex Mono each have one declaration in its own module, imported only by the pages and layouts that set them. Their variable classes go on those pages' wrappers.
  - Every page renders the same fonts as before.
- **Verification:** `docs/verification/T0116.md`.

### T0117 — Import a paper when only arXiv's metadata API declines (F165)

- **Status:** VERIFY · **Branch:** `codex/t0117-arxiv-metadata-fallback` · **Depends on:** the T0086 check record (stacked).
- **Allowed areas:** `src/lib/arxiv-parsers.ts` (new `parseArxivAbsPage`), `src/lib/arxiv-ingestion.ts` (the metadata step), `tests/arxiv.test.mts`, this card, `docs/verification/T0117.md`, row F165.
- **Requirements:**
  - When the export API answers 403, make one request for the paper's `arxiv.org/abs/<id>` page and read the same metadata from its citation tags, `og:url` and subjects.
  - 429, Retry-After, 404, invalid metadata and network failures behave exactly as before, with no fallback request.
  - The Milestone 16 resolver (`ingestion/resolve.ts`) is not changed.
- **Verification:** `docs/verification/T0117.md`.

### T0118 — The unit URL follows the view shown (F133, F134)

- **Status:** VERIFY · **Branch:** `codex/t0118-part-url-sync` · **Depends on:** T0117 (stacked).
- **Allowed areas:** `src/lib/workspace-routes.ts` (new `partForView`), `src/components/paper-upload.tsx` (the toolbar mode switch and the Paper test open/close handlers), `tests/workspace-routes.test.mts`, this card, `docs/verification/T0118.md`, rows F133 and F134.
- **Requirements:**
  - On a unit route, the toolbar's Lesson/Checkpoint switch replaces the URL with `?part=lesson` or `?part=check`.
  - Opening the Paper test from the toolbar sets `?part=test`; closing it (or its re-check) drops the part, so the part-less URL keeps the unit's saved view.
  - Each new URL is marked applied before it is set, so open panels and the view are not reset.
- **Verification:** `docs/verification/T0118.md`.

### T0119 — Run signatures expire (F145, F041)

- **Status:** VERIFY · **Branch:** `codex/t0119-signature-expiry` · **Depends on:** T0118 (stacked).
- **Allowed areas:** `signIngestionRun` and `verifyIngestionRunSignature` in `src/lib/ingestion/jobs.ts`, their tests in `tests/ingestion-jobs.test.mts`, this card, `docs/verification/T0119.md`, rows F145 and F041.
- **Requirements:**
  - The hand-off header becomes `<unix ms>.<HMAC-SHA256 of "jobId.unix ms">`.
  - The receiver rejects signatures older than 5 minutes or more than 1 minute ahead, and the old job-id-only format.
  - The comparison stays constant-time, and an unset secret still fails closed.
  - Sender and receiver change together. A kick refused during a deploy is recovered by the next poll or the daily sweep, as `kickIngestionJob` documents.
- **Verification:** `docs/verification/T0119.md`.

### T0120 — The kick test no longer depends on the clock (F166)

- **Status:** VERIFY · **Branch:** `codex/t0120-ci-signature-clock` · **Depends on:** T0119.
- **Allowed areas:** the kick test in `tests/ingestion-jobs.test.mts`, this card, `docs/verification/T0120.md`, rows F166 and F167.
- **Requirements:**
  - The kick test checks that the sent signature verifies, instead of comparing it with a second signature made with a later `Date.now()`.
  - No application code changes.
- **Verification:** `docs/verification/T0120.md`.

### T0121 — Storage's `exists()` reads object info (F167)

- **Status:** VERIFY · **Branch:** `codex/t0121-storage-exists-contract` · **Depends on:** T0120.
- **Allowed areas:** `package.json` and `package-lock.json` (Dependabot PR #5's updates except `pdfjs-dist`), `objectExists` in `src/lib/ingestion/sources.ts`, the fake Storage API in `tests/research-fake-db.mts`, the `store` tests in `tests/research-sources.test.mts`, this card, `docs/verification/T0121.md`, rows F167 and F168.
- **Requirements:**
  - Apply `@supabase/supabase-js` 2.119.2, React and React DOM 19.3.1, `@types/react` 19.3.3 and `@types/node` 24.19.4.
  - `pdfjs-dist` stays at 6.4.299. Upgrading it changes the stored extractor version and needs its own ticket (F168).
  - storage-js 2.119 `exists()` reads `object/info` and returns `false` only for a missing key. Every other failure throws. `objectExists` relies on that, so a rejected request (an invalid key, a missing bucket) makes `store` retry rather than mark the job dead with `SOURCE_OBJECT_MISSING`.
  - The fake answers `GET object/info/<bucket>/<path>` like Supabase Storage: the object's info, or HTTP 400 with `statusCode: "404"`, `code: "NoSuchKey"`. Its HEAD route is removed.
- **Verification:** `docs/verification/T0121.md`.

### T0122 — Upgrade `pdfjs-dist` to 6.5.438 deliberately (F168)

- **Status:** VERIFY · **Branch:** `codex/t0122-pdfjs-6-5-upgrade` · **Depends on:** T0121.
- **Allowed areas:** `package.json` and `package-lock.json` (`pdfjs-dist` only), `.github/dependabot.yml`, the version-stating comments in `src/lib/document/pdf-layer.ts`, `src/lib/anchors/page-text.ts`, `src/lib/anchors/coords.ts` and `src/components/research/pdf-document-viewer.module.css`, the extractor-version and eval-guard assertions in `tests/document-pdf-layer.test.mts` and `tests/document-build.test.mts`, the six `fixtures/research/benchmark/pages/*.json` (`extractorVersion` only, unless the owner approves a regeneration) and the extraction section of `fixtures/research/benchmark/README.md`, this card, `docs/verification/T0122.md`, rows F051 and F168.
- **Do not touch:** the applied migration `supabase/migrations/20261118120000_document_builds.sql` (its comment is an example of the version pattern, and applied migrations stay as applied), the `doc-v1-elements` fixtures (they record the build that produced them), the anchor test data in `tests/research-viewer.test.mts` and `tests/research-workspace.test.mts` (a 6.4.299 anchor is still valid data), stored builds, and the pdf.js renderer worker (`GlobalWorkerOptions.rendererSrc` stays unset).
- **Requirements:**
  - `pdfjs-dist` is exactly 6.5.438, and new builds record `pdfjs-6.5.438/pt-v1`. The tests are changed first and fail on 6.4.299.
  - **Server parity:** for the sample paper and the T0039 corpus (12 arXiv PDFs, held locally and not committed), the 6.5.438 legacy build in Node gives the same page count, `page.view`, rotation, page text and item geometry (`str`, `transform`, `width`, `height`, `dir`, `fontName`, `hasEOL`) as 6.4.299.
  - **Browser parity:** the T0039 harness (`scripts/spikes/research/`), run on 6.5.438 in the built-in browser, again shows that browser `TextLayer` page text equals the Node page text on every page, with the same div-to-item correspondence and selection round-trip checks.
  - **Benchmark fixtures:** each of the six is re-extracted with 6.5.438 as the README describes, from a PDF whose SHA-256 matches the README. If every page text is byte-identical, only `extractorVersion` changes. **If any page text differs, stop and ask the owner** before regenerating anything (the gold spans point into that text).
  - **Eval guard (F051):** the guard test is version-neutral and also covers the new `legacy/build/pdf.renderer.mjs`: no `isEvalSupported`, no `eval(`/`new Function(`, and only core-js's `Function('return this')`.
  - **Viewer CSS:** the `.textLayer` rules in `pdfjs-dist/web/pdf_viewer.css` are compared with those copied into `pdf-document-viewer.module.css`, and any difference is applied or recorded.
  - **`TextLayer.update()`:** 6.5 no longer re-measures each div on update (pdf.js #22045); the viewer calls it on zoom and rotation. Confirm in the harness that a zoomed text layer still lines up with the canvas, or record what does not.
  - **Stored 6.4.299 builds stay as they are.** The build key (`paper_version_id`, `builder_version`, `pdf_source_id`) does not include the extractor version, so nothing is rebuilt, and no code compares versions at runtime. With identical page text, their offsets hold on the 6.5.438 text layer. The §7.6 recovery ladder has no stored annotations to run on yet.
  - **Dependabot:** `pdfjs-dist` leaves the `minor-and-patch` group, so a future pdf.js update arrives as its own pull request instead of blocking routine updates.
- **Non-goals:** the renderer worker, other pdf.js features in 6.5, rebuilding stored papers, the plan's own mentions of 6.4.299.
- **Verification:** `docs/verification/T0122.md`.

## Owner polish (2026-12-02)

Requested by the owner on 2026-12-02 ("the font just doesn't feel right and it's not standardized"; a loading bar for paper ingestion): a visible signal of how long a paper is taking to process, and one consistent typeface rule. Each ticket is small and stacked on the one before it.

### T0133 — Paper processing shows progress across the whole pipeline

- **Status:** COMPLETE — accepted by the owner on 2026-12-02 and merged to `main` through PR #6. Open checks: pacing on a 40+ page paper in production and a screen reader pass (`docs/verification/T0133.md`). · **Branch:** `codex/t0133-ingestion-progress` · **Depends on:** T0053.
- **Allowed areas:** `src/components/research/ingestion-view.ts`, a new `src/components/research/ingestion-progress.tsx`, the two places that show ingestion status (`research-workspace.tsx`, `research-home.tsx`) and their stylesheet, `startedAt` on `IngestionStatusSchema` and in `getIngestionStatus`, their tests, this card, `docs/verification/T0133.md`, rows F169 and F170.
- **Requirements:**
  - One bar across the whole pipeline, not only the embed step. The job's steps are grouped into five stages (Find, Download, Read, Split, Index); the current one is marked and finished ones are filled.
  - Steps are weighted by their rough share of a run. Embed fills with its `embedded`/`total` count; a step with no count eases toward its end over time but never passes 90% of the step, so the bar reaches a step's end only when the job does.
  - An elapsed timer counts from the job's `created_at` (`startedAt` on the status response), so it survives a reload; before the first status it counts from when the request was sent.
  - The same component shows on the research home while the request resolves and on the paper page until the paper is askable.
  - Only the status sentence is a live region; the timer and bar update silently. Reduced motion stops the spinner, sheen and width transition.
  - No time-remaining estimate: there is not enough run history to give an honest one (F170).
- **Verification:** `docs/verification/T0133.md`.

### T0134 — One type rule across the app

- **Status:** COMPLETE — accepted by the owner on 2026-12-02 and merged to `main` through PR #6. Open checks: /login signed out and the profile page (`docs/verification/T0134.md`). · **Branch:** `codex/t0134-type-system` · **Depends on:** T0133 (stacked).
- **Allowed areas:** `src/app/fonts/`, the layouts and pages that import a font (`dashboard/layout.tsx`, `login/page.tsx`, `page.tsx`, the root layout's comment), a `data-unit` flag on the paper heading in `paper-upload.tsx`, `font-family`, `font-size`, `font-weight` and `letter-spacing` declarations in `src/app/*.css` and `src/components/**/*.module.css`, `tests/first-load.test.mts`, this card, `docs/verification/T0134.md`.
- **Requirements:**
  - Geist sets everything the app says: interface, page and section titles, headings, questions and numbers (`--font-display`, tabular figures for counts).
  - Newsreader sets only the paper's own words: its title, passages and quotes (`--font-reading`).
  - Geist Mono sets only keyboard hints and LaTeX source. Plex Sans and Plex Mono are removed.
  - The research paper page is no longer set in monospace.
  - The landing page's product mock follows the same rule as the product.
  - Headings and titles use weight 500. Title sizes use −0.025em tracking.
  - The last off-scale workspace sizes move onto the `--ws-fs-*` steps.
  - Pages keep preloading only the fonts they set (T0116). Geist Mono is not preloaded.
- **Verification:** `docs/verification/T0134.md`.

## Launch readiness audit (2026-12-02)

**Owner request (2026-12-02):** "audit my codebase for duplicate functions, competing functions, and competing sources of truth, additionally audit my codebase for wasted and inefficient API requests and database queries … At the end of this I should be able to support users on my app and I will begin advertising the app", then "Yes, draft tickets".

The audit ran against `main` at `cd73c5a` and the live Supabase project (performance and security advisors, table statistics). The full findings, with file and line references, are in `docs/proposals/Launch_Audit_Duplication_And_Requests_2026-12-02.md`. The tickets below cover its P0 list: user-facing bugs, and costs that grow with every concurrent user. The report's P1 and P2 items (parallel-query changes in the research path, sources of truth that can drift, duplicate helpers) need their own tickets after these. T0121 and T0122 are taken by unmerged branches, so this section starts at T0123.

**Owner actions, not tickets:**
- Turn on leaked-password protection: Supabase → Authentication → Password security.
- Before T0124: migrate the project to asymmetric JWT signing keys (Supabase → Project Settings → JWT Keys).

Several of these tickets touch `src/components/paper-upload.tsx`. Their branches are stacked in order (each one starts from the one before), so merge them in number order. Every ticket is PLANNED until the owner names it in a handoff.

| Ticket | Title | Status |
| --- | --- | --- |
| T0123 | Answers up to 20,000 characters can be graded | VERIFY |
| T0124 | One Supabase Auth check per API request | VERIFY |
| T0125 | Paper reads load only the columns they use | VERIFY |
| T0126 | One request for a course's lesson previews | VERIFY |
| T0127 | A saved answer no longer reloads every attempt | VERIFY |
| T0128 | Recent papers and counts come from the server | VERIFY |
| T0129 | A paper's lesson figures are fetched from arXiv once | VERIFY |
| T0130 | One retry budget per Gemini generation | VERIFY |
| T0131 | Import polling stops and reads without writing | VERIFY |
| T0132 | Index the foreign keys on tables that grow | VERIFY |

### T0123 — Answers up to 20,000 characters can be graded

- **Status:** VERIFY · **Branch:** `codex/t0123-answer-length` · **Depends on:** none.
- **Finding:** these all allow 20,000 characters:
  - the checkpoint textarea (`paper-upload.tsx:1359`)
  - `WorkspaceAnswerSchema` (`paper-workspaces.ts:20-23`)
  - the attempt schema (`attempts.ts:11`)

  `AnswerGradingRequestSchema` allows 8,000 (`grading.ts:14`). An answer of 8,001–20,000 characters is saved, but `/api/grade` rejects it with "The answer or grading context is incomplete", so it can never be graded.
- **Allowed areas:**
  - `src/lib/grading.ts`, `src/lib/paper-workspaces.ts`, `src/lib/attempts.ts`
  - the answer textarea in `src/components/paper-upload.tsx`
  - the grading prompt's size handling in `src/lib/gemini.ts`, only if the longer answer needs it
  - tests, this card, `docs/verification/T0123.md`
- **Do not touch:** beginner-lesson and synthesis limits, which already import their own constants; grading behaviour.
- **Requirements:**
  - Export one `ANSWER_MAX = 20_000` from `src/lib/grading.ts`.
  - The textarea, the workspace answer schema, the attempt schema and the grading request all use it.
  - Do not lower the limit. Saved drafts of up to 20,000 characters must still parse.
- **Acceptance:** a test grades a 15,000-character answer request through schema validation. Lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0123.md`. Manually: submit a 10,000-character answer on a local server and see it graded.
- **Deviation:** the size cap in `src/app/api/grade/route.ts` (160,000 → 172,000) is outside the allowed areas. Without it, the longer answer would use up the request's JSON-escaping headroom.

### T0124 — One Supabase Auth check per API request

- **Status:** VERIFY · **Branch:** `codex/t0124-local-jwt-auth` · **Depends on:** T0123 (stacked); the owner's JWT signing-key migration.
- **Finding:**
  - Every API call runs `getClaims()` in `src/proxy.ts:31`, then `getUser()` in `src/lib/required-auth.ts:33`. `getUser` is always a network request to Supabase Auth, and `getClaims` is one too until the project uses asymmetric signing keys.
  - A cold dashboard load makes about 10 API calls, so 10–20 Auth round-trips.
  - The browser also calls `getUser` (`auth-nav.tsx:34`, on mount and on every auth event; `profile-panel.tsx:26`).
- **Allowed areas:** `src/lib/required-auth.ts`, `src/proxy.ts`, `src/components/auth-nav.tsx`, `src/components/profile-panel.tsx`, `src/lib/supabase-auth.ts`, tests, this card, `docs/verification/T0124.md`.
- **Do not touch:** route handlers, apart from the `DELETE` handlers named below; the login and confirm flows; RLS.
- **Requirements:**
  - Once signing keys are asymmetric, `requireApiUser`, `requireApiAuth` and `getAuthStatus` decide from `getClaims()`: `sub` is the user id, plus `email` and `is_anonymous`. They make no Auth network request when the JWT verifies locally.
  - The `DELETE` handlers keep a `getUser()` check, so a revoked session cannot delete data:
    - `api/papers/[paperId]`
    - `api/attempts`
    - `api/attempts/[id]`
    - `api/folders/[folderId]`
    - `api/flags`
  - Status mapping is unchanged: an unreachable Auth or JWKS gives `unavailable`, and an invalid token gives `unauthenticated`.
  - The browser reads the signed-in email from the session or from the layout, not from `getUser`.
  - Record the accepted trade-off: a revoked session keeps read and write access until its JWT expires (default 1 hour).
- **Acceptance:**
  - Tests cover claims success, an anonymous user, invalid claims and an unavailable Auth service.
  - On a local server, one API call makes no request to `/auth/v1/user` (seen in the network log or the Supabase Auth logs).
- **Verification:** `docs/verification/T0124.md`.

### T0125 — Paper reads load only the columns they use

- **Status:** VERIFY · **Branch:** `codex/t0125-narrow-paper-reads` · **Depends on:** T0124 (stacked).
- **Finding:** `loadOwnedPaper` selects `extracted_text` (up to 1M characters) plus `sections`, which repeats the same text (`paper-workspaces-store.ts:23,74`). It runs on:
  - every autosave (`saveWorkspaceProgress`, `:122` and `:164`)
  - every `GET /api/guides` and `GET /api/questions`
  - ask, figure ask, orientation, synthesis and re-check
  - the three PDF routes (`:177`, `:188`, `:211`), which only need `pdf_path`

  Today's papers average about 43K characters, and longer papers cost proportionally more.
- **Allowed areas:**
  - `src/lib/paper-workspaces-store.ts` and its callers in `src/lib/*-store.ts`
  - `src/lib/generation-cache-store.ts`
  - the `src/app/api/**` routes that call `loadOwnedPaper`
  - tests, this card, `docs/verification/T0125.md`
- **Do not touch:**
  - The `GET /api/papers/[paperId]` response shape. It still returns the text.
  - The section display normalizers (`withPlainSectionTitles` and the others).
- **Requirements:**
  - Add narrow owned-paper loaders: one for ownership and PDF (`id,revision,updated_at,pdf_path`) and one for learning (`sections,progress,paper_metadata,revision,updated_at`, without `extracted_text`).
  - Each caller uses the narrowest loader that serves it. Only `GET /api/papers/[paperId]` reads `extracted_text`.
  - Ownership checks and the 404 wording stay exactly the same.
- **Acceptance:** tests assert the selected columns per loader. Autosave, lesson generation, ask and PDF download behave as before on a local server.
- **Verification:** `docs/verification/T0125.md`.

### T0126 — One request for a course's lesson previews

- **Status:** VERIFY · **Branch:** `codex/t0126-batch-lesson-previews` · **Depends on:** T0125 (stacked).
- **Finding:** `course-page.tsx:67-81` sends one `/api/guides?artifactId=` per unit, all at once. `paper-summary.tsx:33-36` does the same, 4 at a time. Each request repeats the auth check, a paper read and a full-content artifact query. A 25-unit course makes about 25 requests.
- **Allowed areas:**
  - `src/lib/generation-cache-http.ts`, `src/lib/generation-cache-store.ts`
  - `src/app/api/guides/route.ts`, or a new `src/app/api/guides/previews/route.ts`
  - `src/components/course-page.tsx`, `src/components/paper-summary.tsx`
  - one shared client fetch helper for guide artifacts, also used by the copy at `paper-upload.tsx:683-690`
  - tests, this card, `docs/verification/T0126.md`
- **Do not touch:** generation, the history endpoint's existing parameters, what a preview shows.
- **Requirements:**
  - One request takes a paper id and up to 50 artifact ids. It checks paper ownership once, runs a single `.in("id", ids)` query scoped to the user and paper, and returns only the preview fields.
  - Unknown ids and ids belonging to another user are omitted, not errors.
  - Both components use it, and a 401 behaves the same in both.
- **Acceptance:** opening a course makes one preview request (network log). Tests cover ownership and the id cap.
- **Verification:** `docs/verification/T0126.md`.

### T0127 — A saved answer no longer reloads every attempt

- **Status:** VERIFY · **Branch:** `codex/t0127-local-attempt-append` · **Depends on:** T0126 (stacked).
- **Finding:** after each `POST /api/attempts`, `paper-upload.tsx:402` calls `refreshAttempts()`, which re-downloads up to 500 attempts with full answers and grades (`api/attempts/route.ts:23`). Two other callers refetch needlessly too:
  - attempt deletion (`:354`) already filters local state, then refetches anyway
  - paper deletion (`:381`) refetches everything to drop one paper's attempts
- **Allowed areas:** `src/components/paper-upload.tsx` (attempt state only), `src/app/api/attempts/route.ts` and `src/app/api/attempts/[id]/route.ts` (response bodies only), tests, this card, `docs/verification/T0127.md`.
- **Do not touch:** the attempt schema and grading.
- **Requirements:**
  - The POST returns the saved attempt in the shape the list uses, and the client adds it to local state instead of refetching.
  - Attempt deletion keeps its local filter and drops the refetch.
  - Paper deletion removes that paper's attempts locally.
  - The legacy claim (`:332`), which moves many rows, a 409 conflict, and the user's own Retry still refetch.
  - In `GET /api/attempts`, the legacy count runs in parallel with the list query.
- **Acceptance:** grading one answer makes no `GET /api/attempts` (network log). Results, the streak and activity update immediately.
- **Verification:** `docs/verification/T0127.md`.

### T0128 — Recent papers and counts come from the server

- **Status:** VERIFY · **Branch:** `codex/t0128-recent-paging` · **Depends on:** T0127 (stacked).
- **Finding:**
  - `listPaperWorkspaces` pages by `order("id").limit(21)` (`paper-workspaces-store.ts:62`). The client then sorts each loaded page by `updatedAt` (`paper-library-sidebar.tsx:18`), and only Library and Results load more pages (`paper-upload.tsx:724`).
  - With more than 20 papers, Continue learning and the sidebar show 20 arbitrary papers and can miss the most recent one.
  - "Papers saved" is `papers.length` (`paper-upload.tsx:1577`).
- **Allowed areas:**
  - `src/lib/paper-workspaces-store.ts` (list and cursor)
  - `src/lib/papers-store.ts` (cursor codec)
  - `src/app/api/papers/route.ts`
  - `src/components/use-paper-workspace.ts`, `src/components/paper-library-sidebar.tsx`, `src/components/continue-learning.tsx`, `src/components/paper-library.tsx`
  - the profile count in `src/components/paper-upload.tsx`
  - one new migration
  - tests, this card, `docs/verification/T0128.md`
- **Do not touch:** the attempts cap; folder placement; the paper detail route.
- **Requirements:**
  - The list orders by `(updated_at desc, id desc)` with a keyset cursor over both columns.
  - Add a migration with the index `paper_workspaces(user_id, updated_at desc, id desc)`.
  - The first response includes `totalPapers`, a count query run in parallel with the page, and the profile shows it.
  - Client sorting by recency stays harmless but is no longer relied on.
  - Old id-only cursors get a 400 that the client recovers from by reloading the first page.
- **Acceptance:**
  - A test with 25 papers, where the newest-updated has the highest id, still returns it first.
  - Locally, after editing an old paper, Continue learning shows it first.
- **Verification:** `docs/verification/T0128.md`.

### T0129 — A paper's lesson figures are fetched from arXiv once

- **Status:** VERIFY · **Branch:** `codex/t0129-stored-lesson-figures` · **Depends on:** T0128 (stacked).
- **Finding:**
  - Every new lesson re-downloads the paper's arXiv HTML (up to 10 MB) and each figure's image (`lesson-figure-fetch.ts`, `generation-cache-store.ts:75-78`), all through the shared arXiv gate.
  - The gate spaces requests at least 3 s apart across all users (`arxiv_paper_ingestion.sql:30`), as arXiv's policy requires.
  - The lesson has a 20 s figure budget (`FIGURE_BUDGET_MS`). As users generate lessons at the same time, they queue behind each other and lessons lose their figures.
  - The in-memory HTML cache (`:15`) rarely survives between serverless invocations.
- **Allowed areas:**
  - `src/lib/lesson-figure-fetch.ts`, `src/lib/generation-cache-store.ts`
  - a new server-only store module for stored figures
  - one new migration: a figures table keyed by arXiv versioned id, with images in a private Storage bucket or a bytea column within the existing size caps
  - tests, this card, `docs/verification/T0129.md`
- **Do not touch:** the arXiv gate and its spacing; figure selection (`lesson-figures.ts`); lesson generation prompts.
- **Requirements:**
  - The first lesson for a versioned arXiv id stores the extracted figure list and each downloaded image, within the existing size caps.
  - Later lessons for any section of that paper, for any user, read the stored copy and make no arXiv request.
  - A figure that failed to download is retried on a later lesson, not stored as missing forever.
  - Store writes never fail the lesson; on a store error, fall back to today's behaviour.
  - The table is service-role only, like the other tables.
- **Acceptance:** tests show that a second lesson for the same paper makes no download call. Locally, a second unit's lesson shows its figures with no arxiv.org request in the server log.
- **Verification:** `docs/verification/T0129.md`.

### T0130 — One retry budget per Gemini generation

- **Status:** VERIFY · **Branch:** `codex/t0130-gemini-retry-budget` · **Depends on:** T0129 (stacked).
- **Finding:**
  - A 5xx is retried up to 3 times, each reserving one AI call, and the repair round can do the same again (`gemini.ts:137-145`, `:161-166`). That is up to 6 reserved 45 s calls against `maxDuration` 180 (`api/questions/route.ts:5`).
  - `generation-deadline.ts:6-14` still says three calls.
  - During a Gemini outage, a user can spend 6 of their daily allowance on a request that times out.
- **Allowed areas:** `src/lib/gemini.ts` (attempt loop), `src/lib/generation-deadline.ts`, tests, this card, `docs/verification/T0130.md`.
- **Do not touch:** the usage limits; prompts; the repair rules.
- **Requirements:**
  - One budget covers the first try and the repair round: at most 3 reserved calls per generation.
  - No retry starts unless it can finish before the route's `maxDuration`, minus a margin.
  - The client timeout in `generation-deadline.ts` is derived from the same exported constants, and its comment states the real count.
- **Acceptance:** tests with a stubbed 5xx Gemini make at most 3 reservations and stop before the deadline.
- **Verification:** `docs/verification/T0130.md`.

### T0131 — Import polling stops and reads without writing

- **Status:** VERIFY · **Branch:** `codex/t0131-ingestion-polling` · **Depends on:** T0130 (stacked).
- **Finding:**
  - `research-workspace.tsx:100-125` and `research-home.tsx:99` poll an import every 2 s, then every 5 s, with no time limit, including while the tab is hidden. They stop only when the job finishes, so a stuck job is polled forever.
  - Once the job knows its paper version, each poll also runs the `addLibraryItem` write RPC plus 3 queries (`research/submission.ts:214-216`).
- **Allowed areas:**
  - `src/components/research/research-workspace.tsx`, `src/components/research/research-home.tsx`, `src/components/research/polling.ts`
  - the ingestion status read in `src/lib/research/submission.ts`
  - tests, this card, `docs/verification/T0131.md`
- **Do not touch:** the ingestion pipeline, the sweep and the job state machine.
- **Requirements:**
  - Polling pauses while `document.visibilityState` is `hidden` and resumes, with an immediate poll, when the tab is visible again.
  - Polling stops after 15 minutes and shows a "still importing" message with a Check again button.
  - The library item is added once, when the version first becomes known (or idempotently at submission). The status GET performs no writes.
- **Acceptance:**
  - Tests cover the hidden-tab pause and the time limit.
  - A status read issues no `add_library_item` call (unit test of the store).
- **Verification:** `docs/verification/T0131.md`.

### T0132 — Index the foreign keys on tables that grow

- **Status:** VERIFY · **Branch:** `codex/t0132-growth-indexes` · **Depends on:** T0131 (stacked).
- **Finding:** the Supabase performance advisor lists 18 foreign keys with no covering index. Today's tables are under 250 rows, so these four matter only as they grow, but they are the ones on query paths:
  - `ingestion_jobs(paper_version_id)`: the active-job lookup
  - `messages`: the conversation foreign key
  - `library_items(paper_id)`
  - `message_citations(paper_version_id)`
- **Allowed areas:** one new migration, this card, `docs/verification/T0132.md`.
- **Do not touch:** the six unused indexes the advisor names. They serve research search, which is still being built in Milestone 16; reconsider after Phase 2.
- **Requirements:**
  - Add covering indexes for those four foreign keys, matching each constraint's column order.
  - Make the `ingestion_jobs` index partial: `WHERE status IN ('queued','running')`.
- **Acceptance:** after the migration, the advisor no longer lists those four. Lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0132.md`.

## Milestone 17 — Open-source local edition (2026-12-17)

**Owner request (2026-12-17):** "I think I want to just open source this on GitHub … I probably don't need a domain and everything, and it would just run locally on someone's PC … make a giant plan about porting everything", then "do I have to use Supabase? Can I not just use a Postgres database and have everything run via that on their computer?"

**Decisions (owner, 2026-12-17):** plain PostgreSQL with pgvector, started with `docker compose` (or any Postgres 16+ with pgvector through `DATABASE_URL`), not Supabase; a single local user with no sign-in; the existing GitHub repository is made public with its full history; MIT license; each user brings their own Gemini API key.

**Outcome:** someone with Node 24, Docker and a Gemini key runs `git clone`, `npm ci`, `npm run setup`, `npm run dev` and can learn a paper end to end within minutes, with every byte of data on their own machine.

These tickets replace the hosted product's assumptions (Vercel, Supabase Auth/Storage/pg_cron, the beta allowlist, SEO, hugrpt.com). Where an earlier ticket's requirement depends on hosting (for example T0124's JWT verification or T0121's Storage contract), this milestone supersedes it. Phases 1–3 run in order. The owner approved this plan in chat on 2026-12-17; the cards below are its authoritative form. The owner approved the milestone as a batch: tickets are implemented and committed in sequence; pushing, merging to `main`, making the repository public and shutting down hosted services each still need the owner's yes.

| Ticket | Title | Status |
| --- | --- | --- |
| T0135 | Land the unmerged T0121–T0132 branches | VERIFY |
| T0136 | Postgres baseline schema, migration runner, docker compose | VERIFY |
| T0137 | Database access layer; port the SQL function calls (also took T0138a and T0139) | VERIFY |
| T0138a | Port the learning-side table queries | FOLDED into T0137 |
| T0138b | Port the research-side table queries; remove supabase-js | VERIFY |
| T0139 | Paper files on local disk | FOLDED into T0137 and T0138b |
| T0140 | Single local user instead of sign-in | VERIFY |
| T0141 | Ingestion and sweeps in-process | VERIFY |
| T0142 | The Gemini key is the only required setting | VERIFY |
| T0143 | Remove the hosted product surface | VERIFY |
| T0144 | First-run setup and a README for cloners | VERIFY |
| T0145 | License, community files, repository hygiene | VERIFY |

### T0135 — Land the unmerged T0121–T0132 branches

- **Status:** VERIFY · **Branch:** `codex/t0135-baseline` · **Depends on:** T0134.
- **Allowed areas:** merge commits of `codex/t0122-pdfjs-6-5-upgrade` (stacked on T0121) and `codex/t0132-growth-indexes` (stacked T0123–T0132) onto `main`; conflict resolution only; this section; `docs/verification/T0135.md`.
- **Requirements:** both stacks merge with no change beyond conflict resolution; `npm run check` passes; the three new migrations are carried into T0136's baseline instead of being applied to the hosted project.
- **Non-goals:** applying migrations to production, deploying, changing any merged ticket's behaviour.
- **Verification:** `docs/verification/T0135.md`.

### T0136 — Postgres baseline schema, migration runner, docker compose

- **Status:** VERIFY · **Branch:** `codex/t0136-postgres-baseline` (stacked on T0135) · **Depends on:** T0135.
- **Allowed areas:** a new `db/migrations/0001_baseline.sql`; a new `scripts/db.mts`, `scripts/lib/migrations.mts` and their `package.json` script; `tsconfig.json` (include them); a new `docker-compose.yml`; `.env.example` (`DATABASE_URL`); `scripts/eval/local-db.mts`, `scripts/eval/lib/pg-rpc.ts`, `scripts/eval/lib/ingest.ts` and the stub `pg_cron`; the `postgres` dependency; tests for the runner; `docs/verification/T0136/`; follow-up rows.
- **Requirements:**
  - The baseline is the squashed result of every `supabase/migrations/` file, without `service_role` grants, row level security, `storage.*` statements or the pg_cron job. A new `app_users` table replaces each `auth.users` reference and is seeded with one fixed local user ID. Every SQL function the app calls keeps its name, arguments and result.
  - `scripts/db.mts migrate | reset | status` applies `db/migrations/*.sql` in order in one transaction each, recording them in `schema_migrations`; cloners need no `psql`.
  - `docker-compose.yml` runs pgvector on PostgreSQL 18 (`pgvector/pgvector:0.8.1-pg18`, the pgvector line the schema was built on; F171) with a named volume, published on `127.0.0.1:54329` only.
  - The eval harness applies the same baseline (real pgvector when installed, else T0049's stub `vector`); its Supabase stand-ins (roles, `auth`, `storage`, the stub `pg_cron`) are retired.
  - `supabase/migrations/` stays until T0138b so the hosted path keeps building; nothing in `src/` changes here.
- **Non-goals:** changing application data access (T0137–T0138b).
- **Verification:** `docs/verification/T0136.md` — `reset` on an empty container; `status` shows the baseline; the schema matches the old Supabase migrations object for object; every SQL function the app calls exists, and a representative set runs.

### T0137 — Database access layer; port the SQL function calls

- **Status:** VERIFY · **Branch:** `codex/t0137-db-layer` (stacked on T0136) · **Depends on:** T0136.
- **Scope as built (2026-12-17):** the SQL-function and table queries turned out to share stores, so this ticket also did all of T0138a (learning-side tables) and the learning half of T0139 (`src/lib/file-store.ts`, PDF upload, viewing and deletion on local disk). A per-install `DATA_DIR/app-secret` replaces `SUPABASE_SECRET_KEY` for signing generation-recovery tokens. Tests run real SQL against in-process PGlite instead of HTTP fakes.
- **Allowed areas:** a new `src/lib/db.ts`; every `.rpc(` call site; their tests.
- **Requirements:** one shared `postgres` client from `DATABASE_URL`; a typed `callFunction(name, args)` helper that issues `select * from fn(arg => $n …)` with parameters only, never interpolated SQL; results are validated by the existing Zod schemas before use; all 32 `.rpc()` sites move to it with unchanged behaviour.
- **Non-goals:** table queries (T0138a/b).
- **Verification:** `docs/verification/T0137.md`.

### T0138a — Port the learning-side table queries

- **Status:** FOLDED into T0137 · **Branch:** `codex/t0138a-learning-queries` · **Depends on:** T0137.
- **Allowed areas:** paper workspaces, folders, threads, attempts (including `api/attempts` routes), content flags, generation cache, grade challenges, paper and attempt deletion, AI usage; their tests and fakes.
- **Requirements:** each `.from("…")` query becomes parameterized SQL through `db.ts`; every ownership filter (`user_id = …`) is kept; tests fake `db.ts` instead of the Supabase client.
- **Verification:** `docs/verification/T0138a.md`.

### T0138b — Port the research-side table queries; remove supabase-js

- **Status:** VERIFY · **Branch:** `codex/t0138-research-queries` (from T0137), merged onto the chain as `codex/t0138b-research-merge`; also does the research half of T0139 (ingestion sources, built PDFs, PDF delivery) · **Depends on:** T0138a.
- **Allowed areas:** `src/lib/research/`, `src/lib/ingestion/`, `src/lib/retrieval/`, `src/lib/document/`; their tests and `tests/research-fake-db.mts`; `package.json` (remove `@supabase/supabase-js`, `@supabase/ssr` once unused); delete `supabase/migrations/`.
- **Requirements:** as T0138a; after it, `rg "@supabase|createSupabase" src tests` finds nothing except the auth code T0140 removes (which may keep `@supabase/ssr` until then).
- **Verification:** `docs/verification/T0138b.md` — the full app works end to end against local Postgres.

### T0139 — Paper files on local disk

- **Status:** FOLDED into T0137 (learning side) and T0138b (research side) · **Branch:** `codex/t0139-local-files` · **Depends on:** T0138b.
- **Allowed areas:** a new `src/lib/file-store.ts`; the PDF upload, download and deletion paths (`paper-upload.tsx`, `paper-workspaces-store.ts`, `api/papers/[paperId]/pdf/*`, `paper-deletion.ts`, `research/pdf-delivery.ts`, `ingestion/sources.ts`, `ingestion/build-pdf.ts`); `.env.example` (`DATA_DIR`); `.gitignore` (`data/`); their tests.
- **Requirements:** `put`, `get`, `exists`, `remove` under `DATA_DIR` (default `./data`), rejecting any key that resolves outside it; upload is a size-limited multipart POST to the existing upload route; viewing streams the file from the server; ingestion reads and writes sources through the same module.
- **Verification:** `docs/verification/T0139.md`.

### T0140 — Single local user instead of sign-in

- **Status:** VERIFY · **Branch:** `codex/t0140-local-user` (stacked on T0137) · **Depends on:** T0137.
- **Allowed areas:** `src/proxy.ts`, `src/lib/required-auth.ts`, `src/app/login/`, `src/app/auth/`, `src/components/auth-form.tsx`, `auth-nav.tsx`, `reset-password-form.tsx`, `profile-panel.tsx`, `src/app/dashboard/profile/`, the beta allowlist and feedback-link code, `package.json` (`dev`/`start` host, `@supabase/ssr`), their tests.
- **Requirements:**
  - Every route acts as the seeded local user; no sign-in, sign-up, password reset or sign-out remains.
  - The cross-site write check in `proxy.ts` stays and is tested: a state-changing request whose `Origin` or `Sec-Fetch-Site` is cross-site is refused.
  - `npm run dev` and `npm start` listen on `127.0.0.1` only.
  - The profile page becomes "Data & settings": AI usage and deleting all local data.
  - `BETA_ALLOWED_EMAILS` is removed; the feedback link points to the repository's GitHub Issues.
- **Verification:** `docs/verification/T0140.md`.

### T0141 — Ingestion and sweeps in-process

- **Status:** VERIFY · **Branch:** `codex/t0141-in-process-jobs` (stacked on `codex/t0138b-research-merge`) · **Depends on:** T0138b.
- **Allowed areas:** `src/app/api/internal/ingestion/`, the callers of the ingestion kick, a new `src/instrumentation.ts`, `vercel.json` (delete), `.env.example`, route `maxDuration` settings, their tests.
- **Requirements:** a new ingestion job starts in-process with `after()` instead of a signed HTTP self-call; on server start and every 10 minutes the server runs the ingestion sweep and the attempt-retention cleanup formerly done by pg_cron; `INGESTION_HMAC_SECRET`, `CRON_SECRET`, `VERCEL_ENV` and Vercel plan limits are removed; a restart resumes stuck jobs.
- **Verification:** `docs/verification/T0141.md`.

### T0142 — The Gemini key is the only required setting

- **Status:** VERIFY · **Branch:** `codex/t0142-byo-key` (stacked on T0140; done before T0141, which it does not need) · **Depends on:** T0140.
- **Allowed areas:** `src/lib/ai-usage.ts` and the limit parsing, the research workspace flag, a first-run setup card on the dashboard, `api/internal/database-check` and `gemini-check` (delete), a new `scripts/doctor.mts`, `.env.example`, their tests.
- **Requirements:** unset AI limits default to 60/day and 5/min per account and 450/day and 10/min per project (env vars still override; `AI_USAGE_PAUSED` stays); the research workspace is on unless disabled; with no `GEMINI_API_KEY` the dashboard explains how to get one instead of failing on the first AI call; `npm run doctor` checks Node, `DATABASE_URL`, pgvector, pending migrations, a writable `DATA_DIR` and, with `--ai`, one small Gemini call.
- **Verification:** `docs/verification/T0142.md`.

### T0143 — Remove the hosted product surface

- **Status:** VERIFY · **Branch:** `codex/t0143-local-surface` (stacked on T0141) · **Depends on:** T0142.
- **Allowed areas:** `robots.ts`, `sitemap.ts`, `opengraph-image.tsx`, `public/llms.txt`, the public guide pages, `data-handling`, the landing page, hugrpt.com references in `src/` and `public/`, Cloudflare leftovers, their tests.
- **Requirements:** no page or metadata names hugrpt.com or a personal email; `/` opens the dashboard; the data note says data stays on this machine and paper text is sent to Google Gemini; the HUGRPT name stays.
- **Verification:** `docs/verification/T0143.md`.

### T0144 — First-run setup and a README for cloners

- **Status:** VERIFY · **Branch:** `codex/t0144-setup-readme` (stacked on T0143) · **Depends on:** T0143.
- **Allowed areas:** a new `scripts/setup.mts`, `package.json` (scripts, `engines`), `README.md`, `docker-compose.yml` (optional app profile), `.env.example`.
- **Requirements:** `npm run setup` copies `.env.example` to `.env.local` if missing, starts the database container, waits until healthy, migrates and runs `doctor`; the README covers what the app is, prerequisites, a four-step quickstart, using an existing Postgres, troubleshooting and Windows/WSL; `engines.npm` accepts the npm that ships with Node 24.
- **Verification:** `docs/verification/T0144.md` — a fresh clone in an empty folder, following only the README.

### T0145 — License, community files, repository hygiene

- **Status:** VERIFY · **Branch:** `codex/t0145-oss-hygiene` (stacked on T0144) · **Depends on:** T0144.
- **Allowed areas:** `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/` (issue and PR templates, `ci.yml`), `AGENTS.md`, `.gitignore`, moving internal planning and production documents into `docs/history/`.
- **Requirements:** MIT license; contributor guide around `npm run check`; a security note that the app has no authentication and must stay on localhost; CI adds a pgvector service job that migrates and runs a database smoke test; `.gitignore` covers `data/`, `.agents/`, `output/`, `backups/`, `.mcp.json`, `graphify-out/`, `.env.local.save`; a full-history secret scan and a tree search for the hosted project reference, personal emails and production URLs are recorded.
- **Non-goals (owner actions):** rotating hosted keys, making the repository public, deleting the Vercel and Supabase projects, the domain.
- **Verification:** `docs/verification/T0145.md`.

## Future work — Not MVP

Do not implement without new tickets: paper recommendations, Semantic Scholar search, OpenAlex integration, vector similarity search and paper-scoped RAG outside Milestone 16 tickets, cross-paper RAG (allowed only through Milestone 16 Phase 6 tickets, which are written after Phase 3 completes), user mastery graphs, adaptive curricula, spaced repetition (T0036's single delayed re-check is the only authorized exception), social features, collaborative annotation, mobile applications, autonomous agents, fine-tuning, or citation graph visualization.
