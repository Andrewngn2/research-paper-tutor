# Repository Current State

- **Last updated:** 2026-10-10 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Accepted ticket commits:** T0001 merge `cbb474c`; T0002 merge `7269351`; T0003 `7c53a9b`; T0004 `517f852`; T0005 merge `c8cf8b3`; T0006 merge `216982d`; T0007 merge `4f2a070`; T0008 `880cf09`; T0009 `d417710`; T0010 `3a7e224`; T0011 `c92e6ff`; T0012 `e98312d`; T0013 `ccc2d0c`; T0014 `6903aab`; T0015 `fd526cb`; T0016 `cbeb531`; T0017 `bf0e9b3`
- **Repository phase:** Application foundation, local PDF selection and extraction, ordered paper sections, server-side Gemini integration, section guides, structured question generation, local question answering and grading, application-controlled guided reading, server-side Supabase access, browser-profile-scoped attempt persistence, per-paper learning results, Cloudflare Workers deployment configuration, separate landing and learning dashboard routes, an original-PDF reading workspace, and optional email/password account access are accepted. First live deployment, production smoke checks, and service-backed T0017 auth verification remain pending follow-ups.

This snapshot describes the accepted, merged repository state. Ticket scope and verification evidence remain in `docs/Tickets.md` and `docs/Manual_Verification_Guide.md`.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** T0001 — Project Skeleton; T0002 — Research Paper Upload UI; T0003 — PDF Text Extraction; T0004 — Paper Section Model; T0005 — OpenAI Integration Foundation (implemented with Gemini at user direction); T0006 — Structured Question Generation; T0007 — Question Answer Interface; T0008 — Structured Answer Grading; T0009 — Section Guide Generation (accepted with manual-verification follow-ups); T0010 — Guided Reading Flow (accepted with follow-ups); T0011 — Supabase Foundation; T0012 — Save Question Attempts (accepted with manual-verification follow-ups); T0013 — Paper Learning Results (accepted with browser-verification follow-ups); T0014 — MVP deployment (accepted with production-verification follow-ups); T0015 — Separate Landing Page and Learning Dashboard (accepted with manual-verification follow-ups); T0016 — Original-PDF Learning Dashboard (accepted with manual-verification follow-ups); T0017 — Email and Password Login and Sign-Up (accepted with service-backed verification follow-ups).
- **In-progress ticket:** None.
- **Next eligible ticket:** None defined.
- **Implementation reports awaiting acceptance:** None.

T0001 through T0017 are accepted and merged to local `main`. T0003's external-browser picker retest and runtime network capture, T0004's alternate-heading/browser checks, T0006's injected UI failure-recovery checks, T0007's post-fix answer-entry and two-question navigation retest, T0008's browser feedback and injected error-retry checks, T0009's Results guide and browser failure-retry checks, and T0010's section advancement, final-section behavior, controlled AI retry, and AI educational-quality review remain follow-ups. T0012's page reload, application restart, separate-profile isolation, and controlled database-failure checks remain pending; a saved record did load in the browser with its section reference after applying the migration and fixing offset-aware timestamp validation. T0013's data-backed browser checks for two papers, repeat attempts, empty-paper state, and load-error recovery remain pending; calculation checks pass and the user reviewed the results view. T0014's first live Cloudflare deployment, pilot flow, data-backed save/reload, profile isolation, production error handling, and rollback checks remain pending; Cloudflare setup and Supabase privilege observations were reported by the user. T0015's provider-dependent learning path, full keyboard check, and landing-page network trace remain pending follow-ups. T0016's guide-through-grading path, figure/table comparison, external PDF opening, draft retention, second-paper isolation, and controlled failure checks remain follow-ups. T0017's live sign-up, email confirmation, sign-in, reload, sign-out, auth failure recovery, and two-profile attempt isolation remain follow-ups because public Supabase Auth settings were unavailable during implementation verification. T0011's full learning-flow completion was user-reported; see its verification record. Other manual checks listed in the verification guide remain follow-ups. F008 and F011 dependency findings also remain open.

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
│   ├── app/ (App Router landing, dashboard, and login pages, auth confirmation route, layout, global styles, guide, question, grading, attempt persistence, and internal verification API routes)
│   ├── components/ (landing experience, auth form/navigation, 3D scene, local PDF selection and page viewer, extraction, section UI, guide display, question generation, question answering, grading feedback, and guided learning flow)
│   └── lib/ (PDF processing, paper sections, structured guides and flow transitions, questions and grading, saved-attempt types, browser-profile ownership, Gemini generation/grading/verification, server-only Supabase access/configuration, browser Supabase Auth setup, auth feedback/redirect helpers, and gradient-descent model)
├── supabase/migrations/ (server-role-only database access verification function and RLS-protected question-attempt table)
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

## Current architecture and data flow

The landing page at `/` introduces the product; `/dashboard` hosts local PDF selection, original-page viewing, extraction, guided learning, and paper results. `/login` offers optional Supabase email/password sign-up and sign-in, with `/auth/confirm` handling email confirmation; Auth navigation displays the verified user and supports sign-out. The browser keeps PDF selection, extraction, and learning progress in local state. PDF.js extracts selectable PDF text and renders original pages in the browser; image-only PDFs report that OCR is unavailable. Completed question attempts are read and written through server routes using the server-side Supabase secret key. A browser-profile capability is hashed server-side and used to scope each attempt query; account access does not migrate or sync attempts. Per-paper learning results aggregate the selected paper's saved attempts. The app is configured for Cloudflare Workers through OpenNext and Wrangler; request handling runs on Workers (workerd) with Node compatibility APIs. Cloudflare setup was reported complete by the user, but the first production deployment and live behavior checks remain pending.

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
- **T0017 checks:** Lint, type checking, 70 tests, production build, Cloudflare build, and whitespace checks passed. Browser checks covered login navigation, view switching, the missing-configuration state, anonymous dashboard access, invalid confirmation-link recovery, clean console, and desktop/375px layout. Live account and two-profile checks remain unverified because public Supabase Auth settings were unavailable; see the T0017 verification record.
- **Pending manual checks:** T0007 post-fix response entry, submission, and two-question navigation retest; T0008 rendered feedback, invalid-output recovery, and provider-failure UI retry; T0009 Results guide and malformed-output/provider-failure UI retries; T0010 checkpoint completion, section advancement, final-section behavior, controlled AI retry, and educational-quality review; T0012 page reload, application restart, separate-profile isolation, and controlled database failure; T0017 live sign-up, confirmation, sign-in, reload, sign-out, failure recovery, and two-profile attempt isolation; T0004's alternate-heading and section-expansion browser checks; T0003's regular-browser chooser retest and runtime network capture; native picker cancellation; actual screen-reader announcements; full keyboard-only navigation; OS reduced-motion switching; context-loss recovery; low-end GPU performance; and a cross-browser/device matrix. Source review is not a runtime network trace.
- **Development tooling:** F008 records five high-severity audit findings in the development lint dependency chain. A T0017 production-only audit reported three high findings in the existing Wrangler/Miniflare/Sharp chain; F011 records the details. Both remain nonblocking follow-ups.

## Known issues and constraints

- PDF extraction supports selectable text only; scanned/image-only PDFs need OCR, which is not implemented. Selection is local and lost on reload.
- The decorative 3D scene requires WebGL2. The surface is synthetic and for illustration; it does not train a model or depend on selected paper content.
- Gemini verification uses a free-tier model subject to Google's current access and quotas; see the setup notes and [Known Issues and Follow-ups](Known_Issues_And_Followups.md) for F008 and deferred decisions.

## Recent changes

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
- Accepted T0001 through T0017; remaining manual checks are recorded as follow-ups.

## Next decision

No implementation ticket is currently READY. T0014's live production smoke checks and rollback exercise, T0016's remaining browser checks, and T0017's service-backed auth checks remain follow-ups; create a new ticket only if follow-up work requires code changes.
