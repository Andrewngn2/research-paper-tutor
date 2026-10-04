# Research Paper Tutor

An MVP for learning from research papers through guided reading, paper-grounded comprehension questions, free-response answers, rubric-based grading, and learning feedback.

The T0002 implementation branch adds local PDF selection to the Next.js + React + TypeScript landing page and its live monochrome 3D gradient-descent scene. Select or replace one PDF to see its filename and size. The file remains in browser memory and selection is lost on reload. PDF processing, storage, API calls, and learning features arrive in later tickets.

## Run locally

Use Node.js 24 and npm 11. The tested Node version is pinned in `.nvmrc`; with nvm installed, run `nvm install` and `nvm use`.

```sh
npm ci
npm run dev
```

Open the local URL reported by Next.js, normally [http://localhost:3000](http://localhost:3000). Stop the server with Ctrl+C. No API keys, database, or environment files are needed for this ticket.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm test` | Run PDF metadata, size-format, and gradient-descent math tests with Node’s built-in runner |
| `npm run lint` | Run ESLint; warnings fail the check |
| `npm run typecheck` | Generate Next.js route types and run strict TypeScript checks |
| `npm run build` | Create the production build |
| `npm start` | Serve the production build after building |

Use the [T0002 manual checklist](docs/Manual_Verification_Guide.md#t0002--research-paper-upload-ui) for selection behavior and the [T0001 manual checklist](docs/Manual_Verification_Guide.md#t0001--project-skeleton) for the landing page. The runtime packages are Next.js, React, React DOM, GSAP with its React integration, and Three.js. GSAP drives page reveals and desktop scroll pinning; Three.js renders a loss landscape, contour lines, and three computed gradient-descent trajectories in a dynamically loaded WebGL scene. Development packages provide TypeScript, matching type definitions, ESLint, and Next.js lint rules. Exact versions and the dependency tree are pinned in `package.json` and `package-lock.json`.

Selection accepts a nonempty file with a `.pdf` filename (case insensitive) and PDF, unspecified, or generic binary MIME type. Conflicting MIME types and empty files are rejected with a visible error; an invalid replacement preserves the previously selected file. These checks validate file metadata, not PDF contents. Content extraction and malformed-PDF handling belong to T0003. Selection causes no remote upload or AI call.

The setup uses the App Router and plain CSS following the official [installation](https://nextjs.org/docs/app/getting-started/installation) and [ESLint configuration](https://nextjs.org/docs/app/api-reference/config/eslint) documentation. Outfit is bundled locally under the SIL Open Font License, so builds and page rendering need no external font service. See `public/fonts/Outfit-OFL.txt`; the font and license come from the [Google Fonts Outfit directory](https://github.com/google/fonts/tree/main/ofl/outfit). The earlier Geist and Helvetiker assets/licenses remain in the repository but are not loaded by this revision.

The black-and-white hero shows a real 3D loss surface with a quadrilateral grid, level contours, a marked minimum, and moving particles/trails. Each path is calculated with the analytic gradient of the same loss function; particles interpolate those steps for continuous motion. Trajectories repeat for illustration, with a slow camera-relative turn and mouse parallax. Use the fixed pause button to freeze all motion; the operating system’s reduced-motion preference also disables animation. Rendering stops while the scene is offscreen or the document is hidden. WebGL2 support is needed for the decorative scene; if initialization fails, the page content and controls remain usable. The descriptive panels and example-question carousel are illustrative landing-page interactions.

## Start here

- [Repository rules](AGENTS.md)
- [MVP technical design](docs/MVP_Technical_Design.md)
- [Ticket roadmap](docs/Tickets.md)
- [Current repository state](docs/Repo_Current_State.md)
- [Manual verification guide](docs/Manual_Verification_Guide.md)
- [Known issues and follow-ups](docs/Known_Issues_And_Followups.md)
- [Codex ticket handoff template](docs/Codex_Ticket_Handoff_Template.md)

## Operating loop

1. Make product and architecture decisions in the planning chat and capture them in the design and tickets.
2. Choose one `READY` ticket and produce its handoff using the template.
3. Create the ticket's implementation branch from the accepted `main` state. Implement only that ticket.
4. Run the applicable checks and follow the ticket's manual verification steps. Report actual results and anything not checked.
5. Produce the required completion report and move the ticket to `VERIFY` for review.
6. Review the report against acceptance criteria and unexpected scope or dependencies. Record `ACCEPT`, `ACCEPT WITH FOLLOW-UP`, or `FIX REQUIRED`.
7. After acceptance and merge to `main`, mark the ticket `COMPLETE`, update the repository state, and promote eligible dependent tickets to `READY`.
8. Prepare the next handoff. Do not automatically start another ticket.

Acceptance review belongs in the planning chat or PR review. Implementers must not treat successful checks as acceptance or claim an unmerged ticket is complete.

## Next action

Review **T0002 — Research Paper Upload UI** after verification. The user explicitly authorized implementation on the verified T0001 branch before its acceptance and merge; both tickets still require review. Merge T0001 before T0002, then update the merged-state snapshot. The [handoff template](docs/Codex_Ticket_Handoff_Template.md) includes the acceptance-review prompt.

## MVP boundary

The first complete learning loop is T0010. Persistence and basic saved results follow in T0011–T0013. Recommendations, external paper search, vector databases, authentication, social features, adaptive curricula, and autonomous agents require separate future tickets.
