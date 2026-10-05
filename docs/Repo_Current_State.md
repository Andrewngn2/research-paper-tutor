# Repository Current State

- **Last updated:** 2026-10-04 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Accepted ticket commits:** T0001 merge `cbb474c`; T0002 merge `7269351`; T0003 `7c53a9b`; T0004 `517f852`; T0005 merge `c8cf8b3`
- **Repository phase:** Application foundation, local PDF selection and extraction, ordered paper sections, and server-side Gemini verification are accepted.

This snapshot describes the accepted, merged repository state. Ticket scope and verification evidence remain in `docs/Tickets.md` and `docs/Manual_Verification_Guide.md`.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** T0001 — Project Skeleton; T0002 — Research Paper Upload UI; T0003 — PDF Text Extraction; T0004 — Paper Section Model; T0005 — OpenAI Integration Foundation (implemented with Gemini at user direction).
- **In-progress ticket:** None.
- **Next eligible ticket:** T0006 — Structured Question Generation (`READY`), dependent on accepted and merged T0004 and T0005.
- **Implementation reports awaiting acceptance:** None.

T0001 through T0005 are accepted and merged to `main` in dependency order. T0003's external-browser picker retest and runtime network capture, T0004's alternate-heading/browser checks, and other manual checks listed in the verification guide remain follow-ups. F008 development-tooling findings also remain open.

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
│   ├── app/ (App Router layout, page, global styles)
│   ├── components/ (landing experience, 3D scene, local PDF selection, extraction, and section UI)
│   └── lib/ (PDF processing, paper sections, Gemini verification, and gradient-descent model)
├── fixtures/papers/ (attributed CC BY sample paper and provenance)
├── tests/ (PDF metadata/size, extraction, paper sections, Gemini errors, and gradient-descent math)
└── docs/ (planning, ticket, verification, issue, and handoff records)
```

Only the bounded development-only Gemini verification path calls an AI provider. Question generation, guides, grading, persistence, authentication, and learning-flow orchestration do not exist yet.

## Dependencies and scripts

- **Runtime dependencies:** Next.js, React, React DOM, GSAP, `@gsap/react`, Three.js, and `pdfjs-dist` for local PDF text extraction. Exact versions are pinned in `package.json` and `package-lock.json`.
- **Development dependencies:** TypeScript, Node/React/Three.js type definitions, ESLint, and `eslint-config-next`.
- **Available scripts:** `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm start`.
- **T0002 additions:** No packages were added or removed.
- **T0003 addition:** `pdfjs-dist` parses selectable PDF text locally in the browser; its legacy build supports Node-based extraction tests. The built-in Node test runner covers selection metadata, size formatting, PDF extraction outcomes, and gradient-descent math.

## Current architecture and data flow

The browser renders the Next.js/React landing experience. Three.js dynamically renders a decorative monochrome loss landscape with analytic gradient-descent trajectories. GSAP animates page elements. PDF selection validates filename, MIME metadata, and nonzero size, then keeps the selected `File` in local React state. PDF.js reads the selected file in the browser tab and returns its filename, selectable text, status, and any extraction error. No remote upload or persistence occurs. Selection and extraction results are lost on reload. Image-only PDFs report that OCR is unavailable.

Planned learning flow: PDF → extracted text → ordered sections → guide → reading → questions → answers → grading → feedback. The landing page, local PDF selection and extraction, ordered section model, and bounded Gemini verification path exist. T0006 owns the next step: generating paper-grounded structured questions from one section.

## Verification status

- **Automated tests:** `npm test` passed all 41 tests on the merged T0001–T0005 state, including section detection and Gemini provider error handling.
- **Lint:** `npm run lint` passed with zero warnings.
- **Type checking:** `npm run typecheck` passed.
- **Production build:** `npm run build` passed and prerendered `/`.
- **Whitespace:** `git diff --check` passed before merge; resolved merge content also passed `git diff --cached --check`.
- **Manual checks:** T0005's controlled Gemini request returned HTTP 200 using the user's local key; the key was absent from the response, server logs, and production client assets. Its internal route returned HTTP 404 in production. T0003 extracted readable sample text and reported malformed and image-only PDFs clearly. Other previously recorded frontend checks remain as documented.
- **Pending manual checks:** T0004's alternate-heading and section-expansion browser checks, T0003's regular-browser chooser retest and runtime network capture, native picker cancellation, actual screen-reader announcements, full keyboard-only navigation, OS reduced-motion switching, context-loss recovery, low-end GPU performance, and a cross-browser/device matrix. Source review is not a runtime network trace.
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
- Accepted T0001 through T0005; remaining manual checks are recorded as follow-ups.

## Next decision

Hand off T0006 — Structured Question Generation from the accepted `main` baseline. Generate paper-grounded structured questions for one section and complete the 25-sample educational quality evaluation using the acceptance standard in the manual verification guide. Do not implement answer grading, history, adaptation, cross-paper generation, learning-stage orchestration, or persistence.
