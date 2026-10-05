# Repository Current State

- **Last updated:** 2026-10-04 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Accepted ticket commits:** T0001 merge `cbb474c`; T0002 merge `7269351`; T0003 `7c53a9b`
- **Repository phase:** Application foundation, local PDF selection, and local PDF text extraction are accepted.

This snapshot describes the accepted, merged repository state. Ticket scope and verification evidence remain in `docs/Tickets.md` and `docs/Manual_Verification_Guide.md`.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** T0001 — Project Skeleton; T0002 — Research Paper Upload UI; T0003 — PDF Text Extraction.
- **In-progress ticket:** None.
- **Next eligible ticket:** T0004 — Paper Section Model (`READY`), dependent on accepted and merged T0003.
- **Implementation reports awaiting acceptance:** None.

T0001, T0002, and T0003 are accepted and merged to `main` in dependency order. T0003 was accepted with the external-browser picker retest and runtime network capture recorded as follow-ups. F008 development-tooling findings and the other manual checks listed in the verification guide remain follow-ups.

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
│   ├── components/ (landing experience, 3D scene, local PDF selection and extraction UI)
│   └── lib/ (PDF metadata validation, PDF text extraction, and gradient-descent model)
├── fixtures/papers/ (attributed CC BY sample paper and provenance)
├── tests/ (PDF metadata/size, PDF extraction, and gradient-descent math tests)
└── docs/ (planning, ticket, verification, issue, and handoff records)
```

No AI provider integration, persistence, authentication, or learning-flow implementation exists yet.

## Dependencies and scripts

- **Runtime dependencies:** Next.js, React, React DOM, GSAP, `@gsap/react`, Three.js, and `pdfjs-dist` for local PDF text extraction. Exact versions are pinned in `package.json` and `package-lock.json`.
- **Development dependencies:** TypeScript, Node/React/Three.js type definitions, ESLint, and `eslint-config-next`.
- **Available scripts:** `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm start`.
- **T0002 additions:** No packages were added or removed.
- **T0003 addition:** `pdfjs-dist` parses selectable PDF text locally in the browser; its legacy build supports Node-based extraction tests. The built-in Node test runner covers selection metadata, size formatting, PDF extraction outcomes, and gradient-descent math.

## Current architecture and data flow

The browser renders the Next.js/React landing experience. Three.js dynamically renders a decorative monochrome loss landscape with analytic gradient-descent trajectories. GSAP animates page elements. PDF selection validates filename, MIME metadata, and nonzero size, then keeps the selected `File` in local React state. PDF.js reads the selected file in the browser tab and returns its filename, selectable text, status, and any extraction error. No remote upload or persistence occurs. Selection and extraction results are lost on reload. Image-only PDFs report that OCR is unavailable.

Planned learning flow: PDF → extracted text → ordered sections → guide → reading → questions → answers → grading → feedback. The landing page, local PDF selection, and local PDF extraction exist. T0004 owns the next step: representing extracted text as ordered sections.

## Verification status

- **Automated tests:** `npm test` passed all 33 tests on the merged T0001+T0002+T0003 state.
- **Lint:** `npm run lint` passed with zero warnings.
- **Type checking:** `npm run typecheck` passed.
- **Production build:** `npm run build` passed and prerendered `/`.
- **Whitespace:** `git diff --check` passed before merge; resolved merge content also passed `git diff --cached --check`.
- **Manual checks:** Desktop and 375px layouts had no horizontal overflow; heading remained two lines. The 3D scene initialized, animated, paused/resumed, and stopped offscreen. PDF selection/replacement, invalid-type and empty-file rejection, retention of the previous valid selection, reload reset, page controls, and clean browser console were observed using a separate QA tab. T0003 extracted readable text from the committed sample, reported malformed and image-only PDFs clearly, and passed selection/replacement checks in the Codex in-app browser.
- **Pending manual checks:** The T0003 user's regular-browser chooser retest and runtime network capture remain pending, along with native picker cancellation, actual screen-reader announcements, full keyboard-only navigation, OS reduced-motion switching, context-loss recovery, low-end GPU performance, and a cross-browser/device matrix. Source review is not a runtime network trace.
- **Development tooling:** F008 records five high-severity audit findings in the development lint dependency chain; the production-only audit previously reported zero. F008 remains open as a nonblocking follow-up.

## Known issues and constraints

- PDF extraction supports selectable text only; scanned/image-only PDFs need OCR, which is not implemented. Selection is local and lost on reload.
- The decorative 3D scene requires WebGL2. The surface is synthetic and for illustration; it does not train a model or depend on selected paper content.
- See [Known Issues and Follow-ups](Known_Issues_And_Followups.md) for F008 and deferred decisions.

## Recent changes

- Merged T0001's Next.js/React/TypeScript application shell and authorized landing-page revision.
- Merged T0002's local PDF selection, validation tests, monochrome styling, and gradient-descent scene.
- Merged T0003's local PDF text extraction, PDF.js dependency, and attributed sample paper.
- Accepted T0001, T0002, and T0003; remaining manual checks are recorded as follow-ups.

## Next decision

Begin T0004 — Paper Section Model from `codex/t0004-paper-sections`. Represent extracted text as ordered sections with documented fallback behavior. Do not implement AI guides, questions, grading, parser rewrites, or persistence.
