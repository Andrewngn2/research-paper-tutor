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

- **Status:** IN_PROGRESS — configuration guide prepared; Supabase SMTP, domain, redirect, and live mailbox verification pending.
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

- **Status:** VERIFY — implemented and verified on 2026-11-05 pending owner review; not merged or deployed.
- **Branch:** `codex/t0028-hugrpt-brand`, from `main` at `f7afbdf`.
- **User-authorized handoff:** On 2026-11-05 the owner approved the "First Step" HUGRPT logo (pixel smiley with a stair-step grin beside the HÜGRPT pixel wordmark; Ink `#1B1E3C`, Marigold `#FFB61C`, Paper `#F7F4EC`) and asked for it to replace the current wordmark and for the product to be renamed HUGRPT. Approved source files are in the untracked `output/brand/hugr/final-c/`, which stays uncommitted. No merge or deployment. During implementation the owner directed that headers show only the smiley mark, with the full lockup kept for select places (the landing footer).
- **Allowed areas:** One brand logo component with the approved SVG path data copied verbatim; the landing, login and dashboard header and footer wordmarks; the `.wordmark` CSS; App Router `favicon.ico`, `icon.svg` and `apple-icon.png`; user-visible product name in metadata, accessible names, link text and page copy; tests and this ticket's verification.
- **Requirements:** A `lockup | mark | wordmark` component that uses `currentColor`, is decorative inside a named link and otherwise exposes `role="img"` with `aria-label="HUGRPT"`. The book icon and "research paper tutor" text are replaced everywhere, by the mark in headers and the lockup in the landing footer, and unused icon code is removed. The lockup is 28px tall on desktop and 24px on narrow screens (never under 20px); the mark is never under 16px. The logo keeps its aspect ratio, has at least one mark pixel cell of clear space, and fits beside the nav at 375px. The 16px tab icon is crisp. "Research Paper Tutor" is replaced by "HUGRPT" wherever users see or hear it. The package name, `THEME_STORAGE_KEY` (`"rpt-theme"`), database names, environment variables and API routes do not change.
- **Non-goals:** Palette or theme token changes, layout redesigns, marketing copy beyond the name, a PWA/web manifest, Open Graph or social images, email templates, and new dependencies.
- **Acceptance:** Every header shows the mark and the landing footer shows the lockup, in light, dark and system themes at 375px and desktop widths, crisp and without seams; the favicon shows in the tab; header links are named "HUGRPT home" or "HUGRPT workspace"; no "Research Paper Tutor" remains in `src/`; lint, typecheck, tests and build pass.
- **Verification:** `docs/verification/T0028.md`.

## Future work — Not MVP

Do not implement without new tickets: paper recommendations, Semantic Scholar search, OpenAlex integration, vector similarity search, cross-paper RAG, user mastery graphs, adaptive curricula, spaced repetition, social features, collaborative annotation, mobile applications, autonomous agents, fine-tuning, or citation graph visualization.
