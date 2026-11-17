# Repository Current State

- **Last updated:** 2026-11-16 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Accepted ticket commits:** T0001 merge `cbb474c`; T0002 merge `7269351`; T0003 `7c53a9b`; T0004 `517f852`; T0005 merge `c8cf8b3`; T0006 merge `216982d`; T0007 merge `4f2a070`; T0008 `880cf09`; T0009 `d417710`; T0010 `3a7e224`; T0011 `c92e6ff`; T0012 `e98312d`; T0013 `ccc2d0c`; T0014 `6903aab`; T0015 `fd526cb`; T0016 `cbeb531`; T0017 `bf0e9b3`; T0018 merge `83d6916`
- **Repository phase:** The guided reading MVP, original-PDF workspace, browser-profile attempt persistence, Cloudflare build, and Supabase email/password access are accepted. T0018 requires a server-verified Supabase user for the dashboard and learning endpoints and adds email password recovery. First live deployment, production smoke checks, and configured learning-flow verification remain follow-ups.

This snapshot describes the accepted, merged repository state. Ticket scope and verification evidence remain in `docs/Tickets.md` and `docs/Manual_Verification_Guide.md`.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** T0001 — Project Skeleton; T0002 — Research Paper Upload UI; T0003 — PDF Text Extraction; T0004 — Paper Section Model; T0005 — OpenAI Integration Foundation (implemented with Gemini at user direction); T0006 — Structured Question Generation; T0007 — Question Answer Interface; T0008 — Structured Answer Grading; T0009 — Section Guide Generation (accepted with manual-verification follow-ups); T0010 — Guided Reading Flow (accepted with follow-ups); T0011 — Supabase Foundation; T0012 — Save Question Attempts (accepted with manual-verification follow-ups); T0013 — Paper Learning Results (accepted with browser-verification follow-ups); T0014 — MVP deployment (accepted with production-verification follow-ups); T0015 — Separate Landing Page and Learning Dashboard (accepted with manual-verification follow-ups); T0016 — Original-PDF Learning Dashboard (accepted with manual-verification follow-ups); T0017 — Email and Password Login and Sign-Up (accepted with service-backed verification follow-ups); T0018 — Require Supabase Login for the Learning Service (accepted with configured-flow verification follow-ups); T0019 — Deploy and Verify on Vercel; T0020 — Make Saved Attempts Account-Owned; T0021 — Bound AI Usage and Spending; T0023 — Paper Data Disclosure and Deletion; T0024 — Save and Resume Paper Work; T0025 — arXiv URL-First Paper Ingestion; T0026 — Vocabulary-first beginner lessons; T0027 — Reader questions, side-by-side reading, and a daily usage meter; T0028 — HUGRPT brand logo and name; T0029 — Section outline: skip, merge and bad-split detection; T0030 — AI-call estimate at import and a higher daily allowance; T0031 — Flag wrong or confusing AI content; T0032 — Four-part paper synthesis; T0033 — Challenge a grade; T0034 — "Before you read" paper orientation; T0035 — Personal paper summary page; T0036 — Delayed synthesis re-check; T0037 — Ask about a figure; T0082 — Match verbatim quotes on PDF-extracted text; T0079 — Delete saved papers; T0080 — Invite-only beta access.
- **In-progress ticket:** T0022 — Production Signup and Recovery Email (needs an owner-configured custom SMTP sender and domain; the default Supabase sender delivered a confirmation email).
- **Next eligible ticket:** None defined after Milestone 15.
- **Implementation reports awaiting acceptance:** None. The owner accepted T0028 and T0029–T0037 on 2026-11-06, and local `main` was fast-forwarded to `5eeb7fa`; see "Merged on 2026-11-06" below. All ten are COMPLETE in `docs/Tickets.md`. `main` (`f52147b`) was pushed and deployed to Vercel Production (`hugrpt.vercel.app`) on 2026-11-16.

T0001 through T0018 are accepted and merged to local `main`. Earlier ticket follow-ups remain in the manual verification guide. For T0017/T0018, live password recovery, sign-out, and password login reached the dashboard. The initial confirmation link failed, though the account was confirmed in Supabase. Signed-in saved-attempt and AI checks remain pending because this worktree lacks `SUPABASE_SECRET_KEY` and `GEMINI_API_KEY`; token refresh/revocation, controlled Auth outage, and two-profile isolation are also unverified. T0014's live Cloudflare deployment and production checks remain pending. F008 and F011 dependency findings remain open.

## Current repository structure

```text
Exposure-reserach-question-generator/
├── .gitignore
├── .nvmrc
├── README.md
├── package.json / package-lock.json
├── open-next.config.ts / wrangler.jsonc (Cloudflare Workers deployment configuration)
├── next.config.ts
├── eslint.config.mjs
├── tsconfig.json
├── public/fonts/
│   ├── Geist-Variable.ttf / Geist-OFL.txt
│   ├── Helvetiker font data / license (retained, unused by current scene)
│   └── Outfit-Variable.ttf / Outfit-OFL.txt
├── src/
│   ├── app/ (App Router landing, dashboard, paper summary, and login pages, auth confirmation route, layout, global styles, HUGRPT favicons, guide, question, grading, attempt persistence, reader and figure question, synthesis and re-check, grade challenge, orientation, content flag, and internal verification API routes)
│   ├── components/ (landing experience, auth and password-reset forms/navigation, 3D scene, local PDF selection and page viewer, extraction, section UI, guide display, question generation, question answering, grading feedback, and guided learning flow)
│   ├── lib/ (PDF processing, paper sections, structured guides and flow transitions, questions and grading, saved-attempt types, browser-profile ownership, Gemini generation/grading/verification, server-only Supabase access/configuration, browser Supabase Auth setup, server-verified auth guards, auth feedback/redirect helpers, and gradient-descent model)
│   └── proxy.ts (Supabase session-cookie refresh for protected routes)
├── supabase/migrations/ (server-role-only database access verification function and RLS-protected tables for attempts, paper workspaces and versions, folders, AI usage, and content flags)
├── fixtures/papers/ (attributed CC BY sample paper and provenance)
├── tests/ (PDF metadata/size, extraction, paper sections, guide grounding and flow transitions, structured question generation, grading, Gemini errors, and gradient-descent math)
└── docs/ (planning, ticket, deployment, verification, question-quality evaluation, issue, and handoff records)
```

The server-side Gemini integration supports the bounded development verification path, validated section guides and questions with selected-section source references, and rubric-based answer grading. Question generation retries transient 5xx responses; guide generation makes one bounded repair attempt after invalid structured output and validates evidence across punctuation and PDF line-wrap variations while preserving the cited word sequence. The browser uses explicit application-controlled stages from preview through review and final-section completion. Guide, question, answer, and feedback progress remains local to the current session. Completed question attempts are saved through server routes; a random `HttpOnly`, `SameSite=Strict` browser-profile capability scopes reads and writes by its server-side SHA-256 hash. The attempts table has RLS enabled; user-reported grants are limited to the database owner `postgres` and server-side `service_role`, with no grants to `PUBLIC`, `anon`, or `authenticated`. The secret key remains server-side.

## Dependencies and scripts

- **Runtime dependencies:** Next.js, React, React DOM, GSAP, `@gsap/react`, Three.js, `pdfjs-dist` for local PDF text extraction, Zod for structured AI output validation, `@supabase/supabase-js` for Supabase access, and `@supabase/ssr` for browser/server Auth session handling. Exact versions are pinned in `package.json` and `package-lock.json`.
- **Development dependencies:** TypeScript, Node/React/Three.js type definitions, ESLint, `eslint-config-next`, OpenNext Cloudflare adapter, and Wrangler.
- **Available scripts:** `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm start`, `npm run build:cloudflare`, `npm run preview:cloudflare`, and `npm run deploy:cloudflare`.
- **T0002 additions:** No packages were added or removed.
- **T0003 addition:** `pdfjs-dist` parses selectable PDF text locally in the browser; its legacy build supports Node-based extraction tests. The built-in Node test runner covers selection metadata, size formatting, PDF extraction outcomes, and gradient-descent math.
- **T0006 addition:** Zod validates structured question requests and model output before application use.
- **T0011 addition:** `@supabase/supabase-js` is used only in a `server-only` client with `SUPABASE_URL` and `SUPABASE_SECRET_KEY`; the secret key never enters the browser. The fixed access function has execute permission only for Postgres `service_role`.
- **T0012 addition:** No packages added or removed. Saved attempts use the existing Supabase client and validated Zod schemas.
- **T0014 addition:** Pinned OpenNext Cloudflare adapter and Wrangler for packaging/deploying the existing Next.js app to Cloudflare Workers; no new runtime dependency was added.
- **T0016 addition:** No package was added; the existing PDF.js dependency renders original pages in the browser.
- **T0017 addition:** Pinned `@supabase/ssr` for cookie-backed Supabase Auth across Next.js client and confirmation route. The browser receives only the public URL and publishable key; the database secret remains server-side.
- **T0018 addition:** No package added or removed; the existing Supabase Auth clients guard dashboard and API access.
- **T0028–T0037:** No package added or removed; `package.json` and `package-lock.json` are unchanged from `f7afbdf` to `5eeb7fa`.

## Current architecture and data flow

The landing page at `/` is public. `/login` offers Supabase email/password sign-up, sign-in, and recovery; `/auth/confirm` completes email links. A server-verified Supabase user is required for `/dashboard` and every learning or attempt API route. The Proxy refreshes session cookies before protected requests. The dashboard is a persistent workspace shell (`app/dashboard/layout.tsx`) with separate Home, Library, Results, Profile, and paper pages, light and dark themes, a sidebar "Files" tree, and a streak counter. Account-backed folders (`paper_folders`, `paper_folder_items`; RLS on, service role only) are served by `/api/folders` routes behind `requireApiUser`. The activity tracker and streak are computed in the browser from saved attempts (`src/lib/activity.ts`). The browser keeps PDF selection, extraction, and learning progress in local state. PDF.js extracts selectable PDF text and renders original pages in the browser; image-only PDFs report that OCR is unavailable. Completed question attempts use a server-side Supabase secret key and remain scoped to a hashed browser-profile capability, so signing in does not sync attempts across profiles. The app is configured for Cloudflare Workers through OpenNext and Wrangler. Cloudflare setup was user-reported; the first production deployment and live behavior checks remain pending.

Planned learning flow: PDF → extracted text → ordered sections → guide → reading → questions → answers → grading → feedback. The landing page, local PDF selection and extraction, ordered section model, Gemini integration, validated section-guide generation, section-grounded structured question generation, and local free-response answers associated with generated questions exist. T0008 owns rubric-based answer grading and feedback.

## Verification status

- **Automated tests:** `npm test` passed all 64 tests on T0012, including saved-attempt validation and the T0011 Supabase configuration checks.
- **Lint:** `npm run lint` passed with zero warnings on T0011.
- **Type checking:** `npm run typecheck` passed on T0011.
- **Production build:** `npm run build` passed on T0012 before the final timestamp-offset schema refinement and prerendered `/`; dynamic routes include `/api/guides`, `/api/questions`, `/api/grade`, `/api/attempts`, and the internal Gemini and database verification endpoints. Tests, lint, and type checking passed after the refinement.
- **Whitespace:** `git diff --check` passed after T0011 verification and after the merged-state update.
- **Manual checks:** T0005's controlled Gemini request returned HTTP 200 using the user's local key; the key was absent from the response, server logs, and production client assets. Its internal route returned HTTP 404 in production. T0003 extracted readable sample text and reported malformed and image-only PDFs clearly. T0006 generated four structured questions from the selected Introduction; after two consecutive Gemini 503 responses and a successful controlled check, the generation route was updated to retry transient 5xx responses and then returned four validated questions. T0008's live route comparison returned 2/2 for a correct paraphrase, 1/2 for a partial answer, and 1/2 for a misconception against the same rubric. During T0007 browser use, response entry exposed a `currentTarget` event-lifetime error, which was fixed and passed automated checks.
- **T0011 manual checks:** Missing Supabase configuration returned HTTP 503; configured connectivity returned HTTP 200 after migration application; production returned HTTP 404; and the role privilege query returned `true, false, false` for `service_role`, `anon`, and `authenticated`. The user reported completing the end-to-end learning flow.
- **T0012 manual checks:** The user applied the attempts migration. The app then loaded one saved attempt successfully after a timestamp-offset validation fix, displaying its paper and section reference. Initial save/load API failure messages were confirmed. Page reload, application restart, separate-profile isolation, and controlled database permission failures remain pending; see the T0012 verification record.
- **T0014 checks:** Type checking, lint, 66 tests, standard and Cloudflare builds, Cloudflare deploy dry run, local Worker preview, and whitespace checks passed. The user reported Cloudflare Builds, server-side secrets, and Access configured. Supabase checks were user-reported: RLS enabled; grants listed for `postgres` and `service_role` only; `service_role` can execute the fixed database check RPC. Live production deployment, application flow, profile isolation, error handling, and rollback remain pending.
- **T0015 checks:** Lint, type checking, 66 tests, production build, and whitespace checks passed on its implementation branch. Browser checks covered route links, desktop/narrow layout, sample extraction, local-state reset, and retrieval of an existing saved result. A live guide request returned a safe provider-unavailable error; the guide-through-feedback path, complete keyboard check, and landing-page network trace remain follow-ups.
- **T0016 checks:** Lint, type checking, 66 tests, production build, and whitespace checks passed on its implementation branch. Browser checks covered original-page rendering and navigation, view switching without losing PDF position, Preview-stage question gating, sample extraction, selected-paper result retrieval, reload/reset, and 375px layout. A live guide request returned a safe provider-unavailable error; the full question/answer/grading path and other manual checks remain follow-ups.
- **T0017 checks:** Lint, type checking, 70 tests, production build, Cloudflare build, and whitespace checks passed. Browser checks covered login navigation, view switching, the missing-configuration state, anonymous dashboard access, invalid confirmation-link recovery, clean console, and desktop/375px layout. Live account checks were unavailable during the original T0017 review; later recovery and login observations are recorded under T0018. Two-profile checks remain unverified.
- **T0018 checks:** Lint, type checking, 72 tests, Next.js build, Cloudflare build, and whitespace checks passed. Signed-out dashboard and API requests were denied before provider/database work, while a live password reset, sign-out, and password sign-in reached the dashboard. The configured learning and saved-attempt flow, session refresh/revocation, controlled outage, and two-profile isolation remain unverified; see the T0018 verification record.
- **Pending manual checks:** Earlier ticket checks remain listed in the manual verification guide. T0017's confirmation-enabled sign-up callback and two-profile attempt isolation remain incomplete. T0018 still needs a configured signed-in learning/save/reload flow, session refresh and revocation checks, controlled Auth outage, and two-profile isolation. Source review is not a runtime network trace.
- **T0028–T0037 checks:** On the final integration tree, lint, type checking, 317 tests and the Next.js build passed (`docs/verification/Milestone_15_Integration.md`). T0028's header, footer, theme, title and favicon-route checks passed in a local production build. T0029–T0037 were built and checked without live Gemini or Supabase calls, using unit tests and component or server-rendered harnesses. Every signed-in check, the T0031 migration with its RLS and grant checks, the four integration checks, and all AI-quality reviews (synthesis grading, challenges, orientation, re-check and figure answers) still await a human; each ticket's file under `docs/verification/` lists them. T0028 still needs the favicon in a real browser tab, a 1× display check and the iOS home-screen icon.
- **Development tooling:** F008 records five high-severity audit findings in the development lint dependency chain. A T0017 production-only audit reported three high findings in the existing Wrangler/Miniflare/Sharp chain; F011 records the details. Both remain nonblocking follow-ups.

## Known issues and constraints

- PDF extraction supports selectable text only; scanned/image-only PDFs need OCR, which is not implemented. Selection is local and lost on reload.
- The folder tree lists only library pages already loaded (20 at a time) and is hidden below 860px wide. The activity tracker covers 13 weeks; the attempts API returns the newest 500.
- The decorative 3D scene requires WebGL2. The surface is synthetic and for illustration; it does not train a model or depend on selected paper content.
- Gemini verification uses a free-tier model subject to Google's current access and quotas; see the setup notes and [Known Issues and Follow-ups](Known_Issues_And_Followups.md) for F008 and deferred decisions.

## Merged on 2026-11-05: T0026, the learning-page redesign and T0027

The owner merged `codex/t0027-reader-questions`, which contains all of `codex/t0026-beginner-lessons`, into `main` through PR #1 (merge `5808212`). Vercel deployed it to production, and the new routes and screens were confirmed live there.

- **T0026 — Vocabulary-first beginner lessons** (`060a575`, VERIFY):
  - Guide generation is versioned as a beginner lesson. Each lesson has up to three essential terms, labeled background help with an easier check, two grounded multiple-choice questions with feedback for every option, an optional one-sentence explanation, and a recap that separates practice with help from independent answers.
  - Answer options are reordered in code (F020).
  - Progress is saved per lesson version in the workspace progress JSON, and older guides still open.
  - Verification: `docs/verification/T0026.md`.
- **Learning-page redesign** (`060a575`, owner-directed, not a ticket):
  - One `LearningToolbar` (section switcher, Lesson/Checkpoint toggle, Original paper, ⋯ saved-versions menu), a four-step progress bar, one card per step with one main action, and a deep moss `--ws-highlight` accent in light and dark mode.
  - Verification: `docs/verification/Learning_UI_Redesign.md`.
- **T0027 — Reader questions, side-by-side reading, and a daily usage meter** (`a875f99..7517324`, VERIFY):
  - **New routes:** `POST /api/ask` (one grounded answer per question; the server loads the section text, checks highlighted text, keeps only verbatim quotes, and labels background) and `GET /api/usage` (today's account allowance and the Pacific reset time).
  - **New UI:** a resizable side-by-side passage pane on wide screens (`split-reader.tsx`, keyboard-accessible divider, width in `localStorage`); highlight-and-ask with a "Your questions" history (the last 20 per section, saved in workspace progress); "Still unsure? Ask your own question" after wrong lesson answers and imperfect checkpoint feedback; and a usage ring in the top bar.
  - **No new dependencies, tables or migrations.**
  - **Local AI limits** in `.env.local`: account 40/day and 5/minute, project 450/day and 10/minute, sized to the Gemini free tier. Production uses the same values: the owner set them in Vercel and redeployed on 2026-11-05, and a signed-in `GET /api/usage` in production returned `limit: 40`. Before that, production ran account 100/day and 6/minute, and project 400/day and 12/minute.
  - **Checks:** typecheck, lint, 151 tests and build pass at `7517324`. Browser and live checks, AI quality, rulings, and the checks still pending a human are in `docs/verification/T0027.md`.
  - **Follow-ups:** F024–F031.
- **Still open after merge:** the browser checks recorded as not run in `docs/verification/T0027.md`, a phone touch test, and the decision on the side-by-side breakpoint (about a 1,328px viewport today).

## Merged on 2026-11-06: T0028 and Milestone 15 (T0029–T0037)

The owner accepted all ten tickets on 2026-11-06. `codex/milestone-15-integration` (T0028 `003f2fb`, the planning commit `1424301`, nine `--no-ff` ticket merges, the glue commit `08beb41`, and the summary fix `5eeb7fa`) was fast-forwarded into local `main`. It is not pushed or deployed. Integration notes, conflict resolutions and glue edits: `docs/verification/Milestone_15_Integration.md`.

- **T0028 — HUGRPT brand logo and name:** the product is renamed HUGRPT. Headers show the smiley mark alone, the landing footer shows the full lockup, and `favicon.ico`, `icon.svg` and `apple-icon.png` are new.
- **T0029 — Section outline:** an outline panel opens before the first lesson (and from the toolbar) to skip, include, merge and unmerge sections, with back matter skipped by default and a bad-split warning. Merged runs (`merged-<a>-<b>`) work for lessons, checkpoints and `/api/ask`. arXiv imports no longer generate a lesson automatically.
- **T0030 — AI-call estimate:** the outline shows an approximate AI-call count and days at the account's daily limit. The recommended `AI_ACCOUNT_DAY_LIMIT` is now 60; other limits are unchanged.
- **T0031 — Content flags:** learners mark lesson terms and questions, checkpoint questions, grading feedback and reader answers as wrong or confusing, with an optional note, through `/api/flags`. Adds the `content_flags` table (migration `20261106120000_content_flags.sql`; RLS on, service role only; no paper or answer text stored).
- **T0032 — Four-part paper synthesis:** `POST /api/synthesis` generates a grounded rubric once per paper and grades four synthesis answers, saved in workspace progress.
- **T0033 — Challenge a grade:** `POST /api/challenges` allows one re-grade per checkpoint or synthesis answer, with a stored lease. A challenge can only uphold or raise a score, and the original grade is kept. No migration; challenges live in existing JSON.
- **T0034 — "Before you read":** `POST /api/orientation` makes one call for the field, the paper's question with a verbatim quote, 3–5 prerequisites and a difficulty, saved with the paper.
- **T0035 — Paper summary page:** `/dashboard/papers/[paperId]/summary` shows key terms, weak spots, reader questions and the synthesis, with Copy as Markdown and Print. No AI call and no new endpoint.
- **T0036 — Delayed synthesis re-check:** `POST /api/synthesis/recheck` asks the weakest synthesis part again days later and compares it with the earlier grade. The summary hides synthesis answers while a re-check waits (`5eeb7fa`).
- **T0037 — Ask about a figure:** on original PDF pages, learners box a region (pointer, touch or keyboard) and ask about it through `POST /api/ask/figure`; the crop is sent as a bounded PNG. arXiv HTML/LaTeX imports have no PDF pages, so this is PDF uploads only for now.
- **No new dependencies.** One migration (T0031); every other ticket stores data in existing JSON columns.
- **Still open after merge:** the pending human and AI-quality checks above; two owner decisions recorded in the integration file (figure context on the summary page; whether the T0030 estimate counts optional calls); whether to fetch arXiv PDFs for figure questions; and the `src/proxy.ts` matcher, which omits the new routes and `/api/ask` (each route still calls `requireApiUser()`).

## Recent changes

- 2026-11-17: **Production is public** (beta owner step 2). Vercel Deployment Protection is now Standard Protection. Without a Vercel session, `hugrpt.vercel.app` serves `/`, `/login` and `/data-handling` (200); `/dashboard` redirects to `/login`; `/api/papers` returns 401; the internal check route returns 404; and previews still require Vercel sign-in. App use stays invite-only through `BETA_ALLOWED_EMAILS`, which still lists only the owner. Sign-ups remain open, so strangers can create accounts that are blocked from use and that spend from the 30-per-hour auth email limit. Remaining before T0081: choose testers (step 4).
- 2026-11-17: **Owner decisions G2 and G3.** Stay on Vercel Hobby and on Gemini's free tier until the product charges money. Because the free tier may only serve users outside the EEA, Switzerland and the UK (Gemini terms, checked 2026-11-17), beta testers must be outside those regions, and the T0081 tester guide must say so. `/data-handling` already discloses the free tier. The Milestone 16 plan's G2/G3 wording, which lives on the T0038 branch, still needs amending to match.
- 2026-11-17: **Production auth email now uses custom SMTP** (T0022 progress, owner-approved). The owner bought `hugrpt.com` at Cloudflare. `mail.hugrpt.com` is verified in Resend: DKIM and two sending CNAMEs via Auto configure, plus DMARC `p=none` added by Claude; tracking is off. Supabase sends as `HUGRPT <no-reply@mail.hugrpt.com>` through `smtp.resend.com:465` with a sending-only key the owner pasted, and the limit is 30 per hour. The Supabase Site URL is now `https://hugrpt.vercel.app/`, with its `/auth/confirm` and `?flow=recovery` redirects added. A recovery email was delivered and completed in the owner's browser. Still pending: a fresh-address sign-up confirmation and spam placement. Details: `docs/verification/T0022.md`.
- 2026-11-16: **T0079 and T0080 deployed to Vercel Production** (`main` pushed `8811420..c7fa9c4`, built in 29 s; the rollback target is `8811420`). First, with the owner's approval, `BETA_ALLOWED_EMAILS` was added in Vercel Production (Secret type) with **only the owner's email**. Checked on `hugrpt.vercel.app` while signed in as the owner:
  - the dashboard loads (no invite-only page) with the owner's 3 papers;
  - `/api/usage`, `/api/attempts` and `/api/folders` return 200;
  - `DELETE /api/papers/<unknown id>` returns 404 and deleted nothing;
  - "Delete paper" shows on the Attention paper;
  - `/data-handling` has the deletion copy and `/login` has the invite-only, 18+ line;
  - no feedback link shows, because `BETA_FEEDBACK_URL` is unset.

  Until testers are added, every other account sees the invite-only page.
- 2026-11-16: **T0079 and T0080 accepted and merged** into local `main` (`4e5f318`): the beta-readiness tickets `32631ea`, then T0079 by fast-forward (`cff41ae`, `896b56e`), then T0080 with `--no-ff`. **Not pushed or deployed.**
  - **T0079:** `DELETE /api/papers/[paperId]` and a "Delete paper" action. It removes the stored PDF, then the paper's attempts, then the workspace row, which cascades to generation versions, folder placement and flags. A live deletion of the Adam test paper passed.
  - **T0080:** the `BETA_ALLOWED_EMAILS` allowlist on every authenticated API and the dashboard. It fails closed on Vercel production and preview when unset. There is also an invite-only page, an 18+ login line, and a `BETA_FEEDBACK_URL` link.
  - **Checks:** 347/347 tests, lint, typecheck and build pass on the merged tree.
  - **Before pushing:** set `BETA_ALLOWED_EMAILS` in Vercel Production, at least to the owner's email, or production blocks every account. Verification: `docs/verification/T0079.md`, `docs/verification/T0080.md`.
- 2026-11-16: **T0082 accepted, merged and deployed.** `main` was fast-forwarded to `1238cad` and pushed as `d325aaa`; Vercel Production runs `d325aaa`, and the rollback target is `f52147b`. In production, the Adam orientation passed on its first try and persisted, and a PDF-text beginner lesson saved after one repair retry. 6 of that lesson's 9 quotes pass only with the new matcher. A shared `textContainsQuote` (`src/lib/quote-match.ts`) replaces the whitespace-only quote checks in orientation, beginner lessons, reader and figure answers, synthesis and research proposals, including the save-time orientation and rubric checks. It ignores line-end hyphens, spaces before punctuation, ligatures and soft hyphens, and stays case-sensitive. This fixes F032. 329/329 tests, lint, typecheck and build pass. The three real Gemini outputs that failed for the production Adam excerpt now pass. Verification: `docs/verification/T0082.md`.
- 2026-11-16: **Milestone 15 deployed to Vercel Production** (owner-approved). After a local backup of the production `public` schema and data (`backups/*-20261116-223259.*`), `20261106120000_content_flags.sql` was applied to production Supabase. RLS is on, there are no policies, only `service_role` (plus the owner) has grants, and the publishable key gets 401/42501. `AI_ACCOUNT_DAY_LIMIT` changed from 40 to 60 in Production, and `main` was pushed (`f7afbdf..f52147b`). Vercel built `f52147b`, Ready in 41 s. The rollback target is the `f7afbdf` deployment. **The production domain is now `hugrpt.vercel.app`**, and `research-paper-tutor.vercel.app` returns 404. Signed-out checks pass, including 401 for `/api/flags` and the other new routes. Signed in, `/api/usage` reports the 60 limit and the outline, bad-split warning and estimate work. **T0034 "Show orientation" failed twice** with 502 `GEMINI_INVALID_RESPONSE` on a PDF-fallback arXiv import (`1412.6980`), because the verbatim-quote check does not handle PDF line-end hyphens or spaces before punctuation (F032, confirmed by local reproduction). The remaining signed-in checks were stopped at that failure. No rollback was needed. Details: `docs/verification/Milestone_15_Integration.md`, "Production deployment".
- 2026-11-06: The owner accepted T0028 and Milestone 15 (T0029–T0037), and local `main` was fast-forwarded to `5eeb7fa`. Not pushed or deployed yet.
- 2026-11-05: The owner merged PR #1 (T0026, the learning-page redesign and T0027) to `main` as `5808212`, and it was deployed to Vercel Production. A signed-in production check confirmed `/api/usage` and `/api/ask`, the usage ring, the learning toolbar, the step lesson, the side-by-side passage, and saved reader questions. The owner then changed production AI limits to account 40/day and 5/minute, and project 450/day and 10/minute, and redeployed; production reported the new 40/day limit.

- 2026-11-05: Owner accepted the `codex/ux-laws-refinement` UI work (`c2da7c8`–`c9c78af`): Laws of UX refinement; a GitHub-style three-column dashboard with an avatar menu; dark mode; one page per workspace view; button motion and thinking orbs; a landing page with a rotating paper helix, a gradient-descent orb, a scroll-to-open dot door, and a feature catalog; Pixelify Sans for display type with Geist for body text; a 13-week activity tracker on Home and a new Profile page; a streak counter; and nested paper folders with drag and drop. The owner approved applying `20261105160000_paper_folders.sql` to production Supabase, and it was applied and verified (RLS, grants, foreign keys, API, and UI). `main` was fast-forwarded and pushed for Vercel Production. Verification: `docs/verification/UX_Laws_Refinement.md`. This was owner-directed design work, not a numbered ticket.
- 2026-11-04: Owner accepted T0020, T0021, T0023, T0024, and T0025. Production runs `main` with AI limits of account 6/minute and 100/day, and project 12/minute and 400/day.
- 2026-11-04: Owner accepted T0019. `main` was fast-forwarded to `49f80e7`, which contains T0019–T0025, and deployed to Vercel Production at `research-paper-tutor.vercel.app` (Vercel Authentication on all deployments). The owner approved applying the six pending migrations to the production Supabase project, after a local backup. Signed-out and signed-in production flows, two-account isolation, a secret scan, and an Instant Rollback/restore were verified. The Cloudflare Worker was deleted by the owner; Vercel is the only host.
- Merged T0001's Next.js/React/TypeScript application shell and authorized landing-page revision.
- Merged T0002's local PDF selection, validation tests, monochrome styling, and gradient-descent scene.
- Merged T0003's local PDF text extraction, PDF.js dependency, and attributed sample paper.
- Merged T0004's ordered section model and expandable section display.
- Merged T0005's server-side Gemini API configuration and bounded development verification route.
- Merged T0006's structured, Zod-validated section question generation and 25-sample quality evaluation.
- Merged T0007's one-at-a-time question interface, local answer submission, and per-question navigation state.
- Merged T0008's structured rubric-based answer grading, recoverable feedback UI, and focused grading checks. A user-requested bounded retry for transient question-generation 5xx responses is also included and documented as a scope deviation.
- Merged T0009's source-checked section guide generation and retryable guide display. Live sample guide validation and browser recovery checks remain follow-ups.
- Merged T0010's application-controlled guided reading stages, local section progress, and focused transition checks. A live Introduction guide now displays; remaining end-to-end and educational-quality checks are recorded as follow-ups.
- Merged T0011's server-only Supabase access foundation, secret-key configuration, role-restricted connectivity function, and documented manual verification.
- Merged T0012's owner-scoped completed-attempt persistence, retrieval display, explicit failure and retry states, schema migration, and verification documentation. Accepted with manual-verification follow-ups.
- Merged T0013's per-paper learning results and deterministic normalized score/concept summaries. Accepted with browser-verification follow-ups.
- Merged T0014's Cloudflare Workers deployment configuration, build scripts, and deployment/rollback guide. Accepted with live production-verification follow-ups.
- Merged T0015's separate landing and learning dashboard routes. Accepted with provider-dependent and accessibility-verification follow-ups.
- Merged T0016's original PDF viewer, side-by-side guide/questions workspace, and paper-specific progress display. Accepted with provider-dependent and manual-verification follow-ups.
- Merged T0017's optional email/password account screen, confirmation route, signed-in navigation, and safe auth feedback. Accepted with service-backed verification follow-ups.
- Merged T0018's required login guards and user-authorized password recovery. Accepted with configured-flow verification follow-ups.
- Accepted T0001 through T0018; remaining manual checks are recorded as follow-ups.

## Next decision

T0079 and T0080 are deployed (`c7fa9c4`) with only the owner on the beta allowlist. To add testers, replace the Secret `BETA_ALLOWED_EMAILS` value in Vercel Production with the full comma-separated list (owner included), then redeploy. T0081 (beta launch check) needs, in addition: the tester-account approach (custom SMTP for T0022, or sign-ups off with auto-confirmed users), at least one non-owner tester on the allowlist, Standard Protection after T0080 is live, the G2/G3 decisions, and the Supabase Auth Site URL and redirects moved to `hugrpt.vercel.app`. Also resume the remaining Milestone 15 signed-in and AI-quality checks (`docs/verification/T0029.md`–`T0037.md` and `docs/verification/Milestone_15_Integration.md`; T0034 steps 1 and 2 pass since T0082), and update `docs/Deployment.md` for the new production domain `hugrpt.vercel.app`. T0022 stays IN_PROGRESS: configure a custom SMTP sender with a verified domain in Supabase, then verify confirmation and password-recovery emails and invalid-link handling on the production domain. The T0027 browser checks still listed as not run in `docs/verification/T0027.md` and the side-by-side breakpoint decision are also open. Open follow-ups are F013, F014 and F033–F036 in `docs/Known_Issues_And_Followups.md`, plus the per-ticket items listed in `docs/Tickets.md`.
