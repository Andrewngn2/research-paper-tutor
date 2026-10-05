# Manual Verification Guide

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

## Standard sample paper

T0003 selects one public/open text-based paper, saves `fixtures/papers/sample-paper.pdf`, and records title, authors, source URL, reuse terms, and a checksum alongside the fixture. Use that same input for subsequent manual checks. Do not imply a paper exists until it has been added.

Additional equation-heavy, two-column, image-only, or malformed fixtures are later work unless required by the active ticket. Identify the actual input used for each failure check.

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

Current result: **Not run — T0006 and its prerequisites do not exist.**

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

Before the run, the planning reviewer and ticket handoff should specify the acceptance standard for the ratings. Record the distribution and failure examples, not only an average. Do not label poor or ungrounded questions acceptable merely because JSON validates. The acceptance review must explicitly judge the quality evidence before T0007/T0008/T0010 proceed. If fixes are required, keep the subsystem in review or return it to implementation instead of advancing the dependent tickets.

## Other AI features

- **T0008:** Compare correct paraphrases, partial answers, and misconceptions with the same rubric and source. Check reasonable scoring, teaching feedback, and structured-output failure handling.
- **T0009:** Confirm guides prepare the user to read the selected section without replacing the original text or revealing checkpoint answers.
- **T0010:** Verify application-controlled stages end to end, including recovery and the final section.

These checks also require separate software and educational-quality findings. Checklists for other tickets are in `Tickets.md`.

## Acceptance review

Give the planning reviewer the completion report, diff or changed-file list, actual command results, observed manual results, quality evidence where applicable, and unresolved checks. The reviewer evaluates scope and dependencies as well as behavior.

- `ACCEPT`: Criteria and required verification are satisfied.
- `ACCEPT WITH FOLLOW-UP`: Criteria are satisfied; explicitly record nonblocking follow-ups.
- `FIX REQUIRED`: A requirement, scope boundary, or required verification remains unsatisfied. Describe the concrete correction or missing check.

After acceptance and authorized merge, mark the ticket `COMPLETE`, update the merged state snapshot, and prepare the next eligible handoff. A report or passing build alone is not an acceptance decision.
