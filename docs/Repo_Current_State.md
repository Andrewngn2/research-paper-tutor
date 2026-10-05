# Repository Current State

- **Last updated:** 2026-10-05 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Accepted ticket commits:** T0001 merge `cbb474c`; T0002 merge `7269351`; T0003 `7c53a9b`; T0004 `517f852`; T0005 merge `c8cf8b3`; T0006 merge `216982d`; T0007 merge `4f2a070`; T0008 `880cf09`; T0009 `d417710`; T0010 `3a7e224`
- **Repository phase:** Application foundation, local PDF selection and extraction, ordered paper sections, server-side Gemini integration, section guides, structured question generation, local question answering and grading, and application-controlled guided reading are accepted.

This snapshot describes the accepted, merged repository state. Ticket scope and verification evidence remain in `docs/Tickets.md` and `docs/Manual_Verification_Guide.md`.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** T0001 — Project Skeleton; T0002 — Research Paper Upload UI; T0003 — PDF Text Extraction; T0004 — Paper Section Model; T0005 — OpenAI Integration Foundation (implemented with Gemini at user direction); T0006 — Structured Question Generation; T0007 — Question Answer Interface; T0008 — Structured Answer Grading; T0009 — Section Guide Generation (accepted with manual-verification follow-ups); T0010 — Guided Reading Flow (accepted with follow-ups).
- **In-progress ticket:** None.
- **Next eligible ticket:** T0011 — Supabase Foundation (`READY`); it awaits a named implementation handoff.
- **Implementation reports awaiting acceptance:** None.

T0001 through T0010 are accepted and merged to `main`. T0003's external-browser picker retest and runtime network capture, T0004's alternate-heading/browser checks, T0006's injected UI failure-recovery checks, T0007's post-fix answer-entry and two-question navigation retest, T0008's browser feedback and injected error-retry checks, T0009's Results guide and browser failure-retry checks, and T0010's section advancement, final-section behavior, controlled AI retry, and AI educational-quality review remain follow-ups. Other manual checks listed in the verification guide remain follow-ups. F008 development-tooling findings also remain open.

## Current repository structure

```text
Exposure-reserach-question-generator/
├── .gitignore
├── .nvmrc
├── README.md
├── package.json / package-lock.json
├── next.config.ts
├── eslint.config.mjs
├── tsconfig.json
├── public/fonts/
│   ├── Geist-Variable.ttf / Geist-OFL.txt
│   ├── Helvetiker font data / license (retained, unused by current scene)
│   └── Outfit-Variable.ttf / Outfit-OFL.txt
├── src/
│   ├── app/ (App Router layout, page, global styles, guide, question, and grading API routes)
│   ├── components/ (landing experience, 3D scene, local PDF selection, extraction, section UI, guide display, question generation, question answering, grading feedback, and guided learning flow)
│   └── lib/ (PDF processing, paper sections, structured guides and flow transitions, questions and grading, Gemini generation/grading/verification, and gradient-descent model)
├── fixtures/papers/ (attributed CC BY sample paper and provenance)
├── tests/ (PDF metadata/size, extraction, paper sections, guide grounding and flow transitions, structured question generation, grading, Gemini errors, and gradient-descent math)
└── docs/ (planning, ticket, verification, question-quality evaluation, issue, and handoff records)
```

The server-side Gemini integration supports the bounded development verification path, validated section guides and questions with selected-section source references, and rubric-based answer grading. Question generation retries transient 5xx responses; guide generation makes one bounded repair attempt after invalid structured output and validates evidence across punctuation and PDF line-wrap variations while preserving the cited word sequence. The browser uses explicit application-controlled stages from preview through review and final-section completion. Guide, question, answer, and feedback progress remains local to the current session. Persistence and authentication do not exist.

## Dependencies and scripts

- **Runtime dependencies:** Next.js, React, React DOM, GSAP, `@gsap/react`, Three.js, `pdfjs-dist` for local PDF text extraction, and Zod for structured AI output validation. Exact versions are pinned in `package.json` and `package-lock.json`.
- **Development dependencies:** TypeScript, Node/React/Three.js type definitions, ESLint, and `eslint-config-next`.
- **Available scripts:** `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm start`.
- **T0002 additions:** No packages were added or removed.
- **T0003 addition:** `pdfjs-dist` parses selectable PDF text locally in the browser; its legacy build supports Node-based extraction tests. The built-in Node test runner covers selection metadata, size formatting, PDF extraction outcomes, and gradient-descent math.
- **T0006 addition:** Zod validates structured question requests and model output before application use.

## Current architecture and data flow

The browser renders the Next.js/React landing experience. Three.js dynamically renders a decorative monochrome loss landscape with analytic gradient-descent trajectories. GSAP animates page elements. PDF selection validates filename, MIME metadata, and nonzero size, then keeps the selected `File` in local React state. PDF.js reads the selected file in the browser tab and returns its filename, selectable text, status, and any extraction error. No remote upload or persistence occurs. Selection and extraction results are lost on reload. Image-only PDFs report that OCR is unavailable.

Planned learning flow: PDF → extracted text → ordered sections → guide → reading → questions → answers → grading → feedback. The landing page, local PDF selection and extraction, ordered section model, Gemini integration, validated section-guide generation, section-grounded structured question generation, and local free-response answers associated with generated questions exist. T0008 owns rubric-based answer grading and feedback.

## Verification status

- **Automated tests:** `npm test` passed all 60 tests on T0010, including guide evidence normalization and flow transitions.
- **Lint:** `npm run lint` passed with zero warnings on T0010.
- **Type checking:** `npm run typecheck` passed on T0010.
- **Production build:** `npm run build` passed on T0010 and prerendered `/`; dynamic routes include `/api/guides`, `/api/questions`, `/api/grade`, and the internal Gemini verification endpoint.
- **Whitespace:** `git diff --check` passed after T0010 verification and after the merged-state update.
- **Manual checks:** T0005's controlled Gemini request returned HTTP 200 using the user's local key; the key was absent from the response, server logs, and production client assets. Its internal route returned HTTP 404 in production. T0003 extracted readable sample text and reported malformed and image-only PDFs clearly. T0006 generated four structured questions from the selected Introduction; after two consecutive Gemini 503 responses and a successful controlled check, the generation route was updated to retry transient 5xx responses and then returned four validated questions. T0008's live route comparison returned 2/2 for a correct paraphrase, 1/2 for a partial answer, and 1/2 for a misconception against the same rubric. During T0007 browser use, response entry exposed a `currentTarget` event-lifetime error, which was fixed and passed automated checks.
- **Pending manual checks:** T0007 post-fix response entry, submission, and two-question navigation retest; T0008 rendered feedback, invalid-output recovery, and provider-failure UI retry; T0009 Results guide and malformed-output/provider-failure UI retries; T0010 checkpoint completion, section advancement, final-section behavior, controlled AI retry, and educational-quality review; T0004's alternate-heading and section-expansion browser checks; T0003's regular-browser chooser retest and runtime network capture; native picker cancellation; actual screen-reader announcements; full keyboard-only navigation; OS reduced-motion switching; context-loss recovery; low-end GPU performance; and a cross-browser/device matrix. Source review is not a runtime network trace.
- **Development tooling:** F008 records five high-severity audit findings in the development lint dependency chain; the production-only audit previously reported zero. F008 remains open as a nonblocking follow-up.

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
- Accepted T0001 through T0010; remaining manual checks are recorded as follow-ups.

## Next decision

T0011 — Supabase Foundation is READY and awaits a named implementation handoff. T0010 is accepted and merged; its remaining browser and AI-quality checks are documented as follow-ups.
