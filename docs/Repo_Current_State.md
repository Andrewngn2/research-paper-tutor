# Repository Current State

- **Last updated:** 2026-10-04 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Accepted ticket commits:** T0001 merge `cbb474c`; T0002 merge `7269351`
- **Repository phase:** Application foundation and local PDF selection are accepted. PDF extraction is ready for handoff.

This snapshot describes the accepted, merged repository state. Ticket scope and verification evidence remain in `docs/Tickets.md` and `docs/Manual_Verification_Guide.md`.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** T0001 — Project Skeleton; T0002 — Research Paper Upload UI.
- **In-progress ticket:** None.
- **Next eligible ticket:** T0003 — PDF Text Extraction (`READY`), dependent on accepted and merged T0002.
- **Implementation reports awaiting acceptance:** None.

T0001 and T0002 were accepted with follow-ups and merged to `main` in dependency order. T0003 has not started. F008 development-tooling findings and the manual checks listed in the verification guide remain follow-ups.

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
│   ├── components/ (landing experience, 3D scene, local PDF selection)
│   └── lib/ (PDF metadata validation and gradient-descent model)
├── tests/ (PDF metadata/size and gradient-descent math tests)
└── docs/ (planning, ticket, verification, issue, and handoff records)
```

No parser, sample paper fixture, AI provider integration, persistence, authentication, or learning-flow implementation exists yet.

## Dependencies and scripts

- **Runtime dependencies:** Next.js, React, React DOM, GSAP, `@gsap/react`, and Three.js. Exact versions are pinned in `package.json` and `package-lock.json`.
- **Development dependencies:** TypeScript, Node/React/Three.js type definitions, ESLint, and `eslint-config-next`.
- **Available scripts:** `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm start`.
- **T0002 additions:** No packages were added or removed. The built-in Node test runner covers selection metadata, size formatting, and the gradient-descent math.

## Current architecture and data flow

The browser renders the Next.js/React landing experience. Three.js dynamically renders a decorative monochrome loss landscape with analytic gradient-descent trajectories. GSAP animates page elements. PDF selection validates filename, MIME metadata, and nonzero size, then keeps the selected `File` in local React state. No extraction or network upload occurs. Selection is lost on reload.

Planned learning flow: PDF → extracted text → ordered sections → guide → reading → questions → answers → grading → feedback. Only the landing page and local file selection exist. T0003 owns parser selection, extraction, and the public/open sample fixture.

## Verification status

- **Automated tests:** `npm test` passed all 30 tests on the merged T0001+T0002 state.
- **Lint:** `npm run lint` passed with zero warnings.
- **Type checking:** `npm run typecheck` passed.
- **Production build:** `npm run build` passed and prerendered `/`.
- **Whitespace:** `git diff --check` passed before merge; resolved merge content also passed `git diff --cached --check`.
- **Manual checks:** Desktop and 375px layouts had no horizontal overflow; heading remained two lines. The 3D scene initialized, animated, paused/resumed, and stopped offscreen. PDF selection/replacement, invalid-type and empty-file rejection, retention of the previous valid selection, reload reset, page controls, and clean browser console were observed using a separate QA tab.
- **Pending manual checks:** Native picker cancellation, actual screen-reader announcements, full keyboard-only navigation, runtime network capture, OS reduced-motion switching, context-loss recovery, low-end GPU performance, and a cross-browser/device matrix were not verified. Source review is not a runtime network trace.
- **Development tooling:** F008 records five high-severity audit findings in the development lint dependency chain; the production-only audit previously reported zero. F008 remains open as a nonblocking follow-up.

## Known issues and constraints

- PDF selection checks metadata only and cannot confirm the file contains readable PDF content. Selection is local and lost on reload.
- The decorative 3D scene requires WebGL2. The surface is synthetic and for illustration; it does not train a model or depend on selected paper content.
- See [Known Issues and Follow-ups](Known_Issues_And_Followups.md) for F008 and deferred decisions.

## Recent changes

- Merged T0001's Next.js/React/TypeScript application shell and authorized landing-page revision.
- Merged T0002's local PDF selection, validation tests, monochrome styling, and gradient-descent scene.
- Accepted both tickets with the remaining checks recorded as follow-ups.

## Next decision

Prepare the T0003 handoff from `main`. Select and justify a small text-PDF parser, add one public/open sample with provenance and reuse terms, and verify successful and failed extraction outcomes. Do not implement section detection, OCR, AI, storage, or later-ticket features.
