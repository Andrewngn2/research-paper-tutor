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

## Milestone 1 — Application Foundation

### T0001 — Project Skeleton

- **Status:** COMPLETE
- **Dependencies:** None
- **Branch:** `codex/t0001-project-skeleton`
- **Goal:** Create the initial Next.js + React + strict TypeScript application shell.
- **Allowed areas:** Project and package configuration, initial application source, basic global styling, setup instructions in `README.md`.
- **Do not touch / non-goals:** OpenAI, Supabase, PDF parsing, actual file selection, question generation, grading, authentication, paper search, or vector search.
- **Requirements:** Display the product name, a short description, and a placeholder area for a future paper upload. Configure compatible runtime/dependency versions, lint and type-check commands, and a production build. Add only dependencies needed for the skeleton. Do not add artificial tests that only mirror static page markup.
- **Acceptance criteria:** Dependencies install; dev server starts; landing page renders; TypeScript check, lint, and production build pass; no future feature is implemented. Record whether automated tests exist.
- **Manual verification:** Start the dev server, open the landing page, confirm the name, description, and upload placeholder, and check the browser console. Follow the T0001 checklist in the verification guide.

#### User-authorized frontend revision

The user requested a Mantari-inspired frontend in a different palette using `gpt-taste`, then specified real floating 3D research papers and mathematical equations instead of static book images. This revision adds an editorial landing-page layout, local Geist font, GSAP/React page motion, and a dynamically loaded Three.js scene with curved paper meshes and extruded equation glyphs. Allowed areas include frontend components, styles, assets, package configuration, and relevant verification/setup documentation. Preserve the upload placeholder and all original feature non-goals. Verify desktop/mobile layout, 3D motion, pause/resume, reduced-motion handling, section links, descriptive panels, and illustrative question carousel. The example carousel contains fixed marketing prompts, not generated questions or a learning flow. The frontend revision report in the verification guide supplements the original skeleton report.

### T0002 — Research Paper Upload UI

- **Status:** COMPLETE
- **Dependencies:** T0001
- **Branch:** `codex/t0002-paper-upload`
- **Goal:** Select a PDF research paper in the browser.
- **Allowed areas:** Browser file-selection UI, local selection state, file metadata and validation, relevant UI styling.
- **Do not touch / non-goals:** Extraction, remote storage, AI calls, persistence, authentication, or section processing.
- **Requirements:** Display selected filename, file size, and validation errors. Store the selected valid file in local application state; allow replacing the selection.
- **Acceptance criteria:** A valid PDF can be selected and represented in state. Invalid file types are rejected with a clear message. File selection alone causes no remote upload or AI call.
- **Manual verification:** Select a PDF, check name and size, replace it, and try a non-PDF. Check displayed errors and the console.

#### User-authorized T0002 handoff

On 2026-10-03, after the unmerged prerequisite gate was reported, the user explicitly requested work on T0002 with parallel agents on this one ticket. Implement on `codex/t0002-paper-upload` based on verified T0001 commit `0a57f06`. This authorizes a sequencing exception for T0002; it does not accept or merge T0001, change other tickets, or waive verification. Separate agent worktrees own the upload component, validation/tests, and verification/setup documentation. The coordinator integrates and verifies the result. Selection remains local to the browser, with no parsing, remote upload, storage, or AI calls.

#### User-authorized monochrome frontend revision

On 2026-10-03, the user requested `gpt-taste`, a black-and-white palette, and a moving 3D gradient-descent background. This explicitly extends frontend scope on the current `codex/t0002-paper-upload` branch without starting another roadmap ticket or accepting either existing ticket. Replace the decorative floating-paper scene with a computed loss surface and downhill trajectories; update the landing composition, local font asset, monochrome upload styling, focused numerical checks, and verification/setup documentation. Preserve T0002 selection behavior and feature non-goals. No new packages, parser, AI, storage, or architectural layer is required. Verify desktop/mobile readability, scene motion and pause, offscreen suspension, existing controls, selection, and all available checks. See the monochrome revision report in the verification guide. Status remains `VERIFY` pending review.


## Milestone 2 — Paper Processing

### T0003 — PDF Text Extraction

- **Status:** COMPLETE
- **Dependencies:** T0002
- **Branch:** `codex/t0003-pdf-extraction`
- **Goal:** Extract text from the selected PDF through a dedicated module.
- **Allowed areas:** Extraction module, extraction result types, selected-file integration and result/error UI, required parser dependency, one sample paper and its provenance documentation.
- **Do not touch / non-goals:** Section detection, summaries, questions, OpenAI calls, OCR, remote storage, or persistence.
- **Requirements:** Return filename, raw extracted text, extraction status, and error details on failure. Select and justify a suitable text-PDF parser. Add one public/open sample at `fixtures/papers/sample-paper.pdf` and document source and reuse terms. Scanned/image-only PDFs should report the limitation clearly.
- **Acceptance criteria:** The standard text-based sample produces readable text. Malformed, empty-text, and failed extraction inputs receive clear outcomes rather than crashing the application.
- **Manual verification:** Extract the standard sample and compare text with the original paper; try a malformed input and an image-only PDF if available. Record unavailable fixtures rather than claim their results.

### T0004 — Paper Section Model

- **Status:** COMPLETE
- **Dependencies:** T0003
- **Branch:** `codex/t0004-paper-sections`
- **Goal:** Represent extracted paper text as an ordered collection of sections.
- **Allowed areas:** Section domain types, section detection module, extracted-text integration, section-title display.
- **Do not touch / non-goals:** AI guides, questions, grading, parser rewrites, or persistence.
- **Requirements:** Each section has an ID, title, order, and content. Support common headings such as Abstract, Introduction, Background, Method, Experiments, Results, Discussion, and Conclusion. Tolerate heading variations and provide a documented fallback when headings cannot be detected, without discarding the text.
- **Acceptance criteria:** The sample is represented as ordered sections; titles are visible in the UI; unfamiliar headings or missing headings do not crash processing or lose content.
- **Manual verification:** Inspect section titles and order against the sample, open detected content, and check a text input with unconventional or absent headings.

## Milestone 3 — AI Learning Features

### T0005 — OpenAI Integration Foundation

- **Status:** COMPLETE
- **Dependencies:** T0001
- **Branch:** `codex/t0005-openai-foundation`
- **Goal:** Establish the minimal server-side AI integration for later features.
- **Allowed areas:** Server-only AI client, environment configuration and example placeholders, controlled internal verification path, provider error handling, required OpenAI dependency and setup documentation.
- **Do not touch / non-goals:** Questions, guides, grading, summaries, persistence, or client-side credentials. Do not commit real keys or expose a general-purpose public provider proxy.
- **Requirements:** Keep API keys server-side. Use a small client module with explicit configuration and errors. Provide a test or bounded internal verification path and document how to run it without logging credentials.
- **Acceptance criteria:** With a supplied valid key, a controlled server request succeeds. Missing configuration and provider failures are handled clearly. Credentials do not appear in browser responses, client bundles, or logs. An unrun live request must be reported as pending verification.
- **Manual verification:** Run the controlled request with a local key, inspect success, then test missing configuration and a controlled failure. Inspect browser-visible responses for credentials.

### T0006 — Structured Question Generation

- **Status:** COMPLETE
- **Dependencies:** T0004, T0005
- **Branch:** `codex/t0006-question-generation`
- **Goal:** Generate useful comprehension questions from one paper section.
- **Allowed areas:** Question types and Zod schemas, server-side generation function and endpoint, selected-section generation UI, focused generation checks, AI quality evaluation samples/results.
- **Do not touch / non-goals:** Answer grading, history, adaptation, cross-paper generation, learning-stage orchestration, or persistence.
- **Requirements:** Support understanding, mechanism, application, and critique questions; avoid recall-dominated sets. Include ID, type, difficulty, question text, expected concepts, grading rubric, source section, and optional hint. Use structured model output validated with Zod. Preserve grounding and keep expected concepts/rubrics from prematurely revealing answers in the question UI.
- **Acceptance criteria:** One section produces a valid structured question set visible in the UI with type, difficulty, and text. Invalid output and provider failures are recoverable. Questions are answerable from the section. Complete the 25-sample quality evaluation in the verification guide; the reviewer must accept question quality before dependent learning features proceed.
- **Manual verification:** Use the standard paper's Introduction or equivalent section, generate multiple sets, inspect grounding and displayed fields, and exercise malformed-output handling through a controlled test. Software and AI educational-quality results are recorded separately in `docs/Manual_Verification_Guide.md` and `docs/T0006_Question_Quality_Evaluation.md`; Introduction generation was verified in the browser on 2026-10-05, while injected failure recovery remains unverified in the UI.

### T0007 — Question Answer Interface

- **Status:** COMPLETE
- **Dependencies:** T0006
- **Branch:** `codex/t0007-question-answer-ui`
- **Goal:** Let the user answer generated questions.
- **Allowed areas:** Question display and navigation, free-response form, submission and local answer state.
- **Do not touch / non-goals:** Grading, AI feedback, persistence, adaptive questions, or full guided-flow stages.
- **Requirements:** Display one question, accept free-response text, submit it, and maintain answers locally by question. Preserve answers while moving through the current generated set.
- **Acceptance criteria:** The user can navigate a set and submit responses without losing previously entered answers. The UI does not imply that answers have been graded.
- **Manual verification:** Answer two questions, navigate backward and forward, and confirm submitted responses remain associated with the correct questions.

#### User-authorized T0007 handoff

On 2026-10-05, the user accepted T0006 and authorized merging it to `main`, then requested a handoff for the next ticket. Implement only T0007 on `codex/t0007-question-answer-ui` from accepted main commit `7361bdb`. Let the user answer questions in the generated set: display one question at a time, accept free-response text, submit it, and retain answers locally by question while navigating the current set. Do not grade answers or add feedback, persistence, adaptive questions, or full guided-flow stages. Verify that answers to two questions remain with the correct questions after forward and backward navigation, and that the UI makes no grading claim. This handoff authorizes T0007 only; do not start T0008.

#### T0007 acceptance review

- **Decision:** ACCEPT by the user on 2026-10-05. During the user's browser test, response entry exposed a `currentTarget` event-lifetime error; the implementation captured the textarea value before the deferred state update, then passed the focused and full automated checks.
- **Merge:** Fast-forwarded to `main` as `4f2a070` on 2026-10-05. A post-fix browser retest remains a recorded follow-up.

### T0008 — Structured Answer Grading

- **Status:** COMPLETE
- **Dependencies:** T0005, T0006, T0007
- **Branch:** `codex/t0008-answer-grading`
- **Goal:** Evaluate submitted answers against each question's rubric.
- **Allowed areas:** Grading schemas and server function, answer-submission integration, structured feedback UI, focused grading checks and quality samples.
- **Do not touch / non-goals:** Persistence, adaptive curricula, new questions, guides, or autonomous navigation.
- **Requirements:** Send the original question, rubric, source section, and user answer as grading context. Validate score, maximum score, correct concepts, missing concepts, misconceptions, and feedback before display. Reject invalid scores and malformed results. Ground grading in the paper and credit semantically correct wording.
- **Acceptance criteria:** Submitted answers receive valid structured feedback. A correct paraphrase receives credit; a partial answer and misconception receive reasonable feedback. Invalid output and provider failures do not crash the UI.
- **Manual verification:** Live grading-route comparison on 2026-10-05 returned valid structured feedback for a correct paraphrase (2/2), partial answer (1/2), and misconception (1/2), using the same Introduction question, two-criterion rubric, and excerpt from the standard sample paper. The result credited both parts of the paraphrase, identified the omitted incentive in the partial answer, and flagged the unsupported causal claim in the misconception. During the user's follow-up test, question generation returned two consecutive sanitized Gemini 503s while the controlled Gemini check succeeded. At the user's request, the existing generation call now retries transient provider 5xx responses twice; the same sample endpoint then returned four valid questions. This is a documented scope deviation from T0008's grading-only areas. Browser/UI grading and retry observations remain pending because the in-app browser could not connect to the active localhost server. Run the T0008 checklist in `docs/Manual_Verification_Guide.md` to verify rendered feedback, invalid-result recovery, and provider-failure retry in a browser.

#### T0008 acceptance review

- **Decision:** ACCEPT by the user on 2026-10-05. The user confirmed that question generation was working after the provider-retry adjustment and authorized merging. The browser-only feedback and injected error-retry checks remain documented follow-ups.
- **Merge:** Fast-forwarded to `main` as `880cf09` on 2026-10-05 (America/Los_Angeles).

#### User-authorized T0008 handoff

On 2026-10-05, after accepting T0007 and authorizing its merge, the user requested the next ticket handoff. Implement only T0008 on `codex/t0008-answer-grading` from accepted main commit `4f2a070`. Grade submitted free-response answers against each question's rubric and source section, validate structured grading results, and display feedback. Do not add persistence, adaptive curricula, new questions, guides, or autonomous navigation. This handoff authorizes T0008 only; do not start T0009 or other tickets.

## Milestone 4 — Guided Learning

### T0009 — Section Guide Generation

- **Status:** COMPLETE
- **Dependencies:** T0004, T0005
- **Branch:** `codex/t0009-section-guide`
- **Goal:** Provide a short pre-reading guide for a section.
- **Allowed areas:** Guide types and validation (Zod if not already installed), server guide generation, section guide display, focused guide checks.
- **Do not touch / non-goals:** Whole-section replacement summaries, whole-paper summaries, grading changes, navigation orchestration, or persistence.
- **Requirements:** Return a validated objective, prerequisite concepts, key ideas to watch for, important terminology, and reading prompts. Ground the guide in the selected section and encourage reading the original text.
- **Acceptance criteria:** A supported section displays a structured pre-reading guide. Failures are recoverable. The guide prepares the reader without replacing the section or giving away checkpoint answers.
- **Manual verification:** See the T0009 checklist and verification record in `docs/Manual_Verification_Guide.md`. Live provider calls for Introduction and Results were attempted; the first outputs failed exact-evidence validation, and later calls encountered provider outages. Browser display and failure-retry observations remain pending.

#### T0009 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP by the user on 2026-10-05 after review of the implementation. The recorded live sample outputs did not pass evidence validation, and browser failure-retry checks remain pending in the verification guide.
- **Merge:** Fast-forwarded to `main` as `d417710` on 2026-10-05.

### T0010 — Guided Reading Flow

- **Status:** COMPLETE
- **Dependencies:** T0006, T0007, T0008, T0009
- **Branch:** `codex/t0010-guided-reading-flow`
- **Goal:** Combine existing features into one controlled section learning flow.
- **Allowed areas:** Learning stage types and transition logic, composition of existing guide/reading/question/answer/feedback UI, local progress state, focused flow verification.
- **Do not touch / non-goals:** Autonomous model navigation, persistence, recommendation, authentication, or advanced analytics.
- **Requirements:** Use explicit `PREVIEW`, `READING`, `CHECKPOINT`, `FEEDBACK`, `REVIEW`, and `NEXT_SECTION` stages. Application code owns progression; handle the final section clearly. Reuse existing AI functions instead of adding an agent.
- **Acceptance criteria:** A user completes a section from preview through feedback and review, then can advance to the next section or finish the paper. Failed AI requests allow recovery without corrupting the flow.
- **Manual verification:** See the T0010 checklist and verification record in `docs/Manual_Verification_Guide.md`. Automated stage transitions and project quality gates pass; a live selected-section guide displayed and advanced to `READING`. Remaining checkpoint, section advancement, final-section, controlled AI-failure, and educational-quality checks are recorded as follow-ups.

#### T0010 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP by the user on 2026-10-05. The live Introduction guide rendered after the evidence-normalization fix; remaining manual flow and AI-quality checks are recorded in F010 and the verification guide.
- **Merge:** Fast-forwarded to `main` as `3a7e224` on 2026-10-05.

## Milestone 5 — Persistence

### T0011 — Supabase Foundation

- **Status:** COMPLETE
- **Dependencies:** T0010; the core learning flow must work first
- **Branch:** `codex/t0011-supabase-foundation`
- **Goal:** Establish explicit, minimal persistent storage access.
- **Allowed areas:** Supabase dependency and server-side client, environment placeholders, minimum schema/migration and controlled database verification path, setup documentation.
- **Do not touch / non-goals:** Migrating all application objects, saving attempts, authentication, profiles, or results UI.
- **Requirements:** Configure Supabase/PostgreSQL access and document schema setup and credential placement. Restrict privileged database credentials to the server. Define the MVP access boundary before introducing persisted user data; no automatic public exposure of records.
- **Acceptance criteria:** With configured credentials, a controlled database operation verifies access; missing configuration is handled clearly. The existing learning loop still works. No attempt-saving feature or authentication is introduced.
- **Manual verification:** Follow the exact database setup and controlled check in `docs/Manual_Verification_Guide.md#t0011--supabase-foundation`; observed outcomes are recorded there.

#### T0011 acceptance review

- **Decision:** ACCEPT by the user on 2026-10-05 after configured database access returned HTTP 200, missing configuration returned HTTP 503, the production route returned HTTP 404, grants were confirmed as `true, false, false` for `service_role`, `anon`, and `authenticated`, and the user completed the learning flow.
- **Merge:** Fast-forwarded to `main` as `c92e6ff` on 2026-10-05.

### T0012 — Save Question Attempts

- **Status:** COMPLETE
- **Dependencies:** T0008, T0011
- **Branch:** `codex/t0012-save-attempts`
- **Goal:** Persist completed question attempts.
- **Allowed areas:** Attempt types and schema migration, explicit save/load operations, completed grading integration, persistence status/error display, focused persistence verification.
- **Do not touch / non-goals:** Authentication, profiles, analytics, recommendations, or saving every transient UI state.
- **Requirements:** Persist question, paper and section references, user answer, grading result, and timestamp. Report failed saves and define reload retrieval in the MVP access model established in T0011. Use a browser-profile capability cookie as anonymous ownership: the cookie is `HttpOnly`, `SameSite=Strict`, random, long-lived, and never returned to browser script; store only its hash and filter server queries by it. Keep RLS enabled and grants limited to `service_role`. Records are recoverable only in the profile retaining this cookie; this does not add accounts or cross-device recovery.
- **Acceptance criteria:** Completed attempts can be retrieved after page reload and application restart. Failed saves are visible and do not masquerade as success. Retrieved attempts retain the correct paper and section associations.
- **Manual verification:** Submit and grade an answer, save it, reload, restart the application, and retrieve the same attempt. Exercise a controlled database failure.

#### T0012 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP by the user on 2026-10-05 after the saved attempt loaded in the app and its section association appeared. Page reload, application restart, separate-profile isolation, and controlled database failure checks remain pending in `docs/Manual_Verification_Guide.md`.
- **Merge:** Fast-forwarded to `main` as `e98312d` on 2026-10-05 after user authorization.

## Milestone 6 — MVP Results

### T0013 — Paper Learning Results

- **Status:** COMPLETE
- **Dependencies:** T0012
- **Branch:** `codex/t0013-learning-results`
- **Goal:** Show a basic learning summary for a paper.
- **Allowed areas:** Deterministic aggregation of saved attempts, results view and empty/error states, focused calculation checks.
- **Do not touch / non-goals:** Advanced mastery models, recommendation algorithms, gamification, streaks, global leaderboards, or new AI systems.
- **Requirements:** Display questions answered, average score, concepts answered well, and concepts needing review. Define the treatment of repeat attempts and normalize scores if maximum scores differ; document the chosen semantics. T0013 implementation: each saved submission counts as one answered question, including repeated submissions; average each submission's score as a percentage of its maximum; a concept's latest dated classification wins if it appears as both correct and missing.
- **Acceptance criteria:** Results reflect the selected paper's saved attempts, handle an empty paper, and agree with manually calculated counts and scores. Other papers' attempts do not leak into the summary.
- **Manual verification:** Compare the summary against known saved attempts, including different score maxima, repeat attempts, an empty paper, and a second paper.

#### T0013 acceptance review

- **Decision:** ACCEPT WITH FOLLOW-UP by the user on 2026-10-06 after reviewing the results view in the local app. Automated calculation checks pass for differing maxima, repeated submissions, an empty paper, and second-paper isolation. The native PDF chooser prevented an earlier full manual data-backed pass; remaining browser checks are recorded in `docs/Manual_Verification_Guide.md`.
- **Merge:** Fast-forwarded to `main` as `ccc2d0c` on 2026-10-06.

## Milestone 7 — Deployment

### T0014 — Deploy the MVP

- **Status:** COMPLETE
- **Dependencies:** T0013 and all accepted application tickets
- **Branch:** `codex/t0014-mvp-deployment`
- **Goal:** Deploy a working instance of the accepted MVP to an explicitly selected hosting environment.
- **Allowed areas:** Hosting/build configuration, deployment workflow, production environment-variable setup, production database migration/setup, deployment and rollback documentation, and production smoke checks.
- **Do not touch / non-goals:** New product features, application authentication/accounts, changing the anonymous browser-profile attempt ownership model, AI/provider changes, schema redesign, or unrelated cleanup. Do not publish secrets or user attempt content in logs or documentation.
- **Handoff decisions (2026-10-06):** Use the existing Cloudflare Workers project `research-paper-tutor` connected to `Andrewngn2/research-paper-tutor`; restricted pilot access via Cloudflare Access; use the project's `workers.dev` URL for the first deployment; reuse the existing Supabase project already configured for the application. The owner clarified “use the existing project” after the target project question. Do not create provider accounts or projects.
- **Requirements:**
  - Deploy the existing Next.js app on a supported Node.js 24 runtime with production build and server routes working.
  - Configure `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SECRET_KEY` only in server-side deployment secrets; preserve the current optional `GEMINI_MODEL` behavior. Never place privileged values in browser-visible variables or repository files.
  - Apply and verify the accepted Supabase migrations in the selected target project. Preserve RLS and `service_role`-only table grants, and verify every attempt read/write remains scoped to the browser-profile owner hash.
  - Verify production behavior for the home/results UI, PDF extraction in the browser, question/guide/grading server routes, attempt save/load, sanitized failure behavior, and development-only internal verification routes remaining unavailable in production.
  - Document how to configure secrets, apply migrations, deploy, verify the live instance, and roll back to a known-good deployment. Include the chosen hosting provider, access mode, URL, runtime, and operational limitations.
  - Add only the deployment automation needed by the chosen host. Do not add a monitoring vendor, logging service, or other dependency unless concretely required and approved in the handoff.
- **Acceptance criteria:** A clean production deployment serves the accepted MVP; required AI and database configuration works without exposing credentials; selected-profile attempts save and reload while a separate profile cannot read them; production-only checks confirm development routes are unavailable; the documented rollback path is actionable; required build, lint, type, test, and deployment checks pass or their unavailable results are stated.
- **Manual verification:** Open the deployed URL in the selected access mode. Complete a representative paper flow through a saved attempt and paper results, reload and retrieve the attempt, verify a separate profile cannot see it, verify safe handling of missing/bad service configuration without exposing values, confirm development-only routes return unavailable responses, and exercise the documented rollback procedure in the selected hosting environment.
- **Decision:** ACCEPTED by the user on 2026-10-06 after the implementation was merged to `main`. Cloudflare Builds, server-side secrets, and Access were reported configured; the Supabase RLS/grant checks were reported as passing for the app-facing roles. The first live deployment and production smoke/rollback checks remain follow-ups in `docs/Manual_Verification_Guide.md`.

## Milestone 8 — Experience Navigation

### T0015 — Separate Landing Page and Learning Dashboard

- **Status:** COMPLETE
- **Dependencies:** T0010, T0012, T0013; all accepted and merged to `main`.
- **Branch:** `codex/t0015-landing-dashboard-separation`
- **Goal:** Give the public introduction and the paper learning workspace distinct pages, with a clear path between them.
- **Allowed areas:** Next.js page routes, the existing landing and paper-learning components, navigation links, focused layout/styling, and T0015 verification documentation.
- **Do not touch / non-goals:** New learning stages, AI prompts or schemas, API behavior, PDF parsing, database schema or access rules, authentication, a paper library, or a broad visual redesign. Do not change the accepted learning/results semantics.
- **Requirements:**
  - Keep `/` as the landing page for the product introduction, feature explanation, and illustrative example questions. The landing page must no longer render the live PDF selector, section guide, generated questions, answer/grading controls, or paper results.
  - Add `/dashboard` as the learning workspace. Place the existing PDF selection, extraction, section-by-section guide, reading, question, grading, saved-attempt, and per-paper results experience there. Preserve the current learning behavior and server routes.
  - Make the landing page's primary start actions open `/dashboard`; keep its informational links within the landing page. Give the dashboard an obvious link back to `/`, with clear page titles/landmarks and usable keyboard focus.
  - Keep selected files and in-progress guide/question/answer state local to the dashboard session. Navigation away and back may reset that local state; explain this in the UI where the user starts or leaves work. Existing saved attempts must remain retrievable through the current browser-profile ownership model.
  - Make both routes usable at desktop and narrow viewport sizes. Reuse existing components and dependencies where practical.
- **Acceptance criteria:** Opening `/` shows the introduction without learning controls or a saved-attempt request; its start action reaches `/dashboard`. Opening `/dashboard` directly shows the paper workspace and home navigation. The sample-paper learning flow and per-paper results still work there. Saved attempts remain available after dashboard reload; leaving and returning does not misrepresent unsaved local progress as persisted. Existing API and access behavior is unchanged.
- **Manual verification:** Open `/` and `/dashboard` directly and through the visible links at desktop and narrow viewport sizes; check headings, landmarks, keyboard navigation, and browser console. On `/dashboard`, use `fixtures/papers/sample-paper.pdf` to extract text, generate a guide and questions, submit an answer, inspect feedback and results, then reload and confirm the saved attempt returns after reselecting the paper. Navigate home and back during an unfinished session and confirm the local-state reset is communicated. Check that `/` makes no saved-attempt request. Run applicable lint, typecheck, tests, production build, and `git diff --check`; record actual results and any provider/database-dependent steps that could not be completed. Record software behavior separately from AI educational quality.
- **Verification record:** See `docs/Manual_Verification_Guide.md#t0015--separate-landing-page-and-learning-dashboard`. Route, layout, sample extraction, local-state reset, and existing saved-result retrieval checks passed. A live guide request returned a recoverable provider-unavailable message, so question/grading checks await a successful provider call.
- **Acceptance and merge:** The user accepted T0015 on 2026-10-06 and authorized its merge on 2026-10-06. Fast-forwarded to local `main` at `fd526cb`. Provider-dependent and keyboard/network manual checks remain documented follow-ups.

T0016 was started on a separate branch at the user's request before this merge, then merged after T0015.

### T0016 — Original-PDF Learning Dashboard

- **Status:** COMPLETE
- **Dependencies:** T0015, plus the accepted T0010, T0012, and T0013 learning, persistence, and results behavior.
- **Branch:** `codex/t0016-original-pdf-learning-dashboard`; created from the accepted, unmerged T0015 branch at `fd526cb` by explicit user request.
- **Goal:** Make `/dashboard` a focused reading workspace that keeps the original PDF, its figures, and the current section guide together, with a clear path to questions and paper-specific progress.
- **Allowed areas:** Dashboard page and its existing paper-learning component, focused child components and styles, local presentation state for dashboard tabs and the PDF viewer, and T0016 verification documentation. Add focused tests only for behavior that can regress independently of markup.
- **Do not touch / non-goals:** Landing-page redesign; new extraction, OCR, or PDF-to-section page mapping; AI prompts, schemas, or learning-stage semantics; API routes; attempt ownership or database schema; changing the T0013 results calculation; authentication; paper storage or library; cross-device progress; recommendations or advanced analytics. Do not introduce a PDF service or dependency unless the existing browser/PDF.js capabilities cannot meet the required viewer behavior, and justify any addition.
- **Requirements:**
  - Replace the dashboard's landing-style hero with a workspace header that names the selected paper by its available filename, offers paper replacement, and shows the selected section and current learning stage. Before a paper is selected or extracted, show a clear start state and the existing errors/retry actions.
  - Display the **original selected PDF pages** in the dashboard so figures, tables, and page layout remain visible. On desktop, keep the PDF beside the current section's guide or learning panel. On narrow screens, let users switch or stack the panes without losing their place or unsaved answer draft. Provide a clear **Open original PDF** fallback if embedded viewing is unsupported. Keep the file local to the browser, release any temporary object URL on replacement/unmount, and do not claim that detected text sections are mapped to PDF page numbers.
  - Put the validated section guide in a clearly labeled **Guide** view next to the paper. Provide a **Questions** view for the existing generated set, answer entry, grading feedback, question navigation, and retry/save states. Users can switch views without resetting the selected section, current question, draft answer, or feedback. Preserve the application-controlled order of preview, reading, checkpoint, feedback, review, and next section; a tab must not unlock a later stage.
  - Give the dashboard a concise paper-progress area using only existing data: selected filename; section name and position; current stage; question position when a set exists; saved questions answered, normalized average score, concepts answered well, and concepts needing review; and the existing paper-specific attempt history. Label saved-attempt counts and session-only progress distinctly. Show useful empty, loading, and load-error states without displaying another paper's results.
  - Keep accessible labels, headings, keyboard-operated tabs or equivalent navigation, visible focus, and readable PDF/view controls. At desktop and narrow widths, the viewer, guide, questions, and progress must be usable without page-level horizontal overflow. Preserve the notice that file selection and unfinished work reset on reload or navigation, while saved attempts can be retrieved after reselecting and extracting the same paper.
- **Acceptance criteria:** Selecting and extracting `fixtures/papers/sample-paper.pdf` shows its original pages and figures next to the Introduction guide; the PDF can be opened separately when embedded viewing is unavailable. Switching between Guide and Questions preserves the current PDF position and all local answer/feedback state, while the existing stage gates still apply. The workspace displays accurate paper, section, stage, question, and saved-result details for the selected paper. Replacing the PDF clears old local learning state and viewer content; saved results follow the newly extracted paper ID. Reload resets the local PDF and draft state but saved attempts return after reselecting the same paper. Guide, question, grading, and attempt failures remain recoverable. No API, database, AI, or landing-page behavior changes.
- **Manual verification:** At desktop and narrow widths, select the standard sample and compare several visible PDF pages containing figures/tables with the original file; open the fallback viewer. Generate a guide, start questions, enter a draft, switch Guide/Questions and back, navigate questions, grade an answer, and inspect feedback plus save status. Confirm section transitions and that tabs cannot bypass stages. Check selected-paper results, reload/reselect retrieval, replacement with a different PDF, failed attempt loading/saving, focus and keyboard operation, browser console, and page overflow. Run applicable lint, typecheck, tests, production build, and `git diff --check`. Record software behavior separately from AI educational quality and mark service-dependent checks pending if they cannot run.
- **Verification record:** See `docs/Manual_Verification_Guide.md#t0016--original-pdf-learning-dashboard`. Original PDF pages render with the existing PDF.js dependency, page navigation and Guide/Questions gating work, selected-paper results load, and reload/reselect behavior was observed. A live guide request returned a recoverable provider-unavailable message; the question/answer/grading path and some manual checks remain pending review.
- **Acceptance and merge:** The user authorized merging T0016 on 2026-10-06. Its implementation commit `cbeb531` was merged into `main`; provider-dependent and other unobserved manual checks remain follow-ups in the verification guide.

The user authorized starting T0016 before merging accepted T0015, then authorized T0016's merge in a later request.

## Milestone 9 — Optional Account Access

### T0017 — Email and Password Login and Sign-Up

- **Status:** COMPLETE
- **Dependencies:** T0016 and T0012, accepted and merged to `main`.
- **Branch:** `codex/t0017-email-password-auth`
- **Goal:** Let a visitor open a login screen, create an account with an email address and password, sign in, and sign out using the existing Supabase project.
- **Allowed areas:** Login/sign-up page and navigation, focused authentication UI and session handling, Supabase Auth configuration using the existing project, required environment/setup documentation, focused auth tests, and T0017 verification documentation. Add an auth-specific dependency only if the current Supabase/Next.js integration requires it; justify and pin it.
- **Do not touch / non-goals:** Changing the guided learning stages, AI behavior, PDF handling, question attempts or results calculations; migrating anonymous attempts to accounts; account-linked or cross-device progress; profiles; social login; password reset; mandatory login to use `/dashboard`; or a new identity provider. Do not change the `question_attempts` schema, its RLS/grants, or the browser-profile capability ownership filter.
- **Requirements:**
  - Add a visible **Log in** option from the landing page and an accessible login screen with email and password fields and a clear **Sign up with email** option. The sign-up view collects an email address and password, validates required fields, and lets the visitor return to login.
  - Use Supabase Auth for account creation and password sign-in. Handle the project's email-confirmation setting: when confirmation is required, explain that the visitor must check their email and do not present them as signed in before a session exists. Handle the confirmation return path using an allowlisted application URL.
  - Keep the authenticated session across reloads, show an accurate signed-in state, provide sign-out, and return the visitor to a sensible page after successful sign-in. Verify identity from the auth service before any server-side identity-dependent decision; never trust only client-supplied user details.
  - Show clear, recoverable messages for invalid input, incorrect credentials, unconfirmed email, unavailable auth service, and missing public auth configuration without exposing passwords, tokens, privileged keys, or raw provider errors. Keep passwords out of application storage, logs, URLs, and analytics.
  - Keep `/dashboard` usable without an account and preserve the existing browser-profile-scoped attempt save/load behavior for signed-in and signed-out visitors. Explain on the auth screen that an account in this ticket does not move or sync saved attempts between browsers or devices.
  - Keep the Supabase secret key server-side. If a browser auth client is needed, expose only the project's publishable key; use current Supabase guidance for Next.js session storage, confirmation redirects, and deployment configuration. Document the required Supabase Auth settings and local/production redirect URLs without committing credentials.
- **Acceptance criteria:** A visitor can navigate from `/` to the login screen, switch to sign-up, create an account, complete email confirmation when enabled, sign in, reload with the session intact, and sign out. Invalid credentials and auth outages show safe errors with retry available. Anonymous dashboard use and existing attempt save/load still work; signing in or out does not expose another browser profile's attempts or promise cross-device retrieval. No privileged credential appears in browser assets or responses. Lint, type checking, meaningful tests, production build, and applicable Cloudflare build pass or unavailable checks are reported accurately.
- **Manual verification:** With a test email and the existing Supabase project, exercise sign-up, email confirmation, sign-in, reload, sign-out, wrong password, and a controlled auth-service/configuration failure. Check desktop and narrow layouts, keyboard focus, labels, browser console, and safe error text. In two separate browser profiles, confirm anonymous and signed-in dashboard access, existing attempt save/load, and profile isolation; signing in on the second profile must not reveal the first profile's attempts. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run build:cloudflare`, and `git diff --check`; record software results separately from any AI educational-quality checks.
- **Verification record:** See `docs/Manual_Verification_Guide.md#t0017--email-and-password-login-and-sign-up`. Code checks and the unconfigured browser state passed; live Supabase account and two-profile checks remain pending.
- **Acceptance and merge:** The user accepted T0017 on 2026-10-10 (America/Los_Angeles). Fast-forwarded to local `main` as `bf0e9b3`; live Supabase account and two-profile verification remain recorded follow-ups.

## Milestone 10 — Required Account Access

### T0018 — Require Supabase Login for the Learning Service

- **Status:** COMPLETE
- **Dependencies:** T0017, accepted and merged to local `main`. The user authorized starting T0018 on 2026-10-10 while T0017 was still in `VERIFY`.
- **Branch:** `codex/t0018-require-auth`
- **Goal:** Require a valid Supabase Auth session before anyone can use the learning dashboard or its server endpoints.
- **Allowed areas:** Focused server-side session verification and refresh, `/dashboard` access, the existing learning and saved-attempt API routes, login and navigation copy/redirects, focused auth tests, and relevant setup and verification documentation. The user additionally authorized a focused email password-reset flow on 2026-10-10 after live login verification found a confirmed account with an unknown password.
- **Do not touch / non-goals:** Account-linked or cross-device attempt recovery; migrating existing browser-profile attempts; changing `question_attempts` schema, grants, RLS, or browser-profile ownership filtering; changing PDF processing, AI prompts or schemas, learning stages, grading, or results calculations; profiles, social login, other account recovery methods, or a new identity provider. Keep the public landing page, login/sign-up page, and email-confirmation callback available to signed-out visitors.
- **Requirements:**
  - Guard `/dashboard` on the server. Redirect signed-out visitors to `/login` with only a validated, local return destination; after a successful sign-in, take them to the requested dashboard or the default dashboard. Remove the "Continue without an account" path and explain clearly that login is required.
  - Require a server-verified Supabase identity on every learning endpoint: `/api/guides`, `/api/questions`, `/api/grade`, and both methods of `/api/attempts`. Apply the same requirement to development-only internal checks when those routes are enabled. A direct HTTP request must not bypass the page guard or trigger an AI/database operation before authorization succeeds. Do not use client UI state, a supplied user ID, `getSession()` alone, or the `attempt_owner` cookie as proof of login.
  - Follow [current Supabase Next.js SSR guidance](https://supabase.com/docs/guides/auth/server-side/creating-a-client) for cookie-backed server clients and token refresh. Use a server-side Auth user check for protected actions so revoked sessions are denied; do not authorize from an unverified cookie. Keep the existing local sign-out behavior and ensure a signed-out, expired, or malformed session cannot continue using protected pages and endpoints. Handle an unavailable Auth service or missing configuration by denying protected access with a safe, recoverable message; never fall back to anonymous service use.
  - Return a consistent non-cacheable `401` response for unauthenticated API requests and a safe service-unavailable response when verification cannot be completed. Preserve request validation and existing authorized success/error behavior. Keep Supabase privileged keys and Gemini credentials server-side; never include tokens or raw Auth errors in UI, responses, or logs.
  - Preserve the current browser-profile-scoped attempt ownership after login. An account alone does not reveal another browser profile's saved attempts; explain that limitation without promising account sync.
- **Acceptance criteria:** Signed-out visitors can view `/` and `/login`, create/confirm an account, and sign in, but cannot open `/dashboard` or invoke protected endpoints directly. A signed-in visitor can use the existing guided-reading flow and save/load attempts; reload and token refresh retain access. Sign-out, invalid/expired session, and missing Auth configuration deny access, with no AI or database work performed for rejected requests. Separate browser profiles signed into the same account remain isolated by the existing attempt-owner capability. No privileged key or token leaks. Lint, type checking, meaningful tests, production build, and applicable Cloudflare build pass or unavailable checks are reported accurately.
- **Manual verification:** In a configured non-production Supabase project, check `/`, `/login`, sign-up/confirmation, direct `/dashboard` navigation, redirect after login, reload, refresh, and sign-out. While signed out, call each protected API route directly with valid and malformed payloads, plus the development-only checks in a local development run; confirm authorization fails before validation or provider/database work. Repeat with a valid session, then with an expired/invalid session and a controlled Auth outage or missing public configuration. In two browser profiles signed into the same account, confirm learning works in each but one profile cannot read the other's saved attempts. Check desktop and narrow layouts, keyboard navigation, safe error text, browser console, and `Cache-Control`. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run build:cloudflare`, and `git diff --check`; record software behavior separately from AI educational quality.
- **Verification record:** See `docs/Manual_Verification_Guide.md#t0018--require-supabase-login-for-the-learning-service`. Code checks, local signed-out access, and no-config Cloudflare preview passed. Live password recovery, sign-out, and password sign-in reached the dashboard; saved-attempt, AI, refresh, and two-profile checks remain pending because the local server-only keys are unset.
- **Acceptance and merge:** ACCEPT WITH FOLLOW-UP on 2026-10-12 (America/Los_Angeles). Review found no blocking code or scope defect; lint, typecheck, 72 tests, Next.js build, and Cloudflare build passed. The user-authorized implementation was merged to local `main` at `83d6916`. The full configured learning flow, token refresh, controlled Auth outage, and two-profile isolation remain follow-ups, not passing results.

#### User-authorized T0018 handoff

On 2026-10-10, the user requested implementation of T0018 and a report when finished. Start from the T0017 implementation commit `bf0e9b3` on `codex/t0018-require-auth`, without treating T0017 as accepted or merged. Implement only required login for the learning service; keep the existing browser-profile attempt boundary.

## Milestone 11 — Pre-invitation service readiness

The owner chose Vercel as the deployment target on 2026-10-13. These five tickets cover the pre-invitation steps: live deployment verification, account-owned saved work, AI usage controls, production email, and paper-data handling. Complete and verify each ticket before inviting pilot users. Creating these tickets does not select an implementation handoff or change the accepted T0014 Cloudflare history. The existing Cloudflare setup remains historical context until a Vercel deployment is verified.

### T0019 — Deploy and Verify on Vercel

- **Status:** VERIFY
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

- **Status:** VERIFY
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

- **Status:** IN_PROGRESS (branch implementation; live quota, spending, and shared-store verification pending)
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

- **Status:** VERIFY — implementation and local checks complete; live Supabase, two-account, and network checks pending.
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

## Future work — Not MVP

Do not implement without new tickets: paper recommendations, Semantic Scholar search, OpenAlex integration, vector similarity search, cross-paper RAG, user mastery graphs, adaptive curricula, spaced repetition, social features, collaborative annotation, mobile applications, autonomous agents, fine-tuning, or citation graph visualization.
