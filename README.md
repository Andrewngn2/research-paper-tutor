# Research Paper Tutor

An MVP for learning from research papers through guided reading, paper-grounded comprehension questions, free-response answers, rubric-based grading, and learning feedback.

The app has a Next.js + React + TypeScript landing page, a live monochrome 3D gradient-descent scene, and local PDF selection. Select or replace one PDF to see its filename and size. The file remains in browser memory and selection is lost on reload. PDF processing, storage, and learning features are separate capabilities.

## Run locally

Use Node.js 24 and npm 11. The tested Node version is pinned in `.nvmrc`; with nvm installed, run `nvm install` and `nvm use`.

```sh
npm ci
npm run dev
```

Open the local URL reported by Next.js, normally [http://localhost:3000](http://localhost:3000). Stop the server with Ctrl+C. The landing page does not need API credentials. The optional T0005 provider verification setup is below.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm test` | Run the PDF metadata, extraction, gradient-descent, and Gemini error tests with Node’s built-in runner |
| `npm run lint` | Run ESLint; warnings fail the check |
| `npm run typecheck` | Generate Next.js route types and run strict TypeScript checks |
| `npm run build` | Create the production build |
| `npm start` | Serve the production build after building |

Use the [T0002 manual checklist](docs/Manual_Verification_Guide.md#t0002--research-paper-upload-ui) for selection behavior and the [T0001 manual checklist](docs/Manual_Verification_Guide.md#t0001--project-skeleton) for the landing page. The runtime packages are Next.js, React, React DOM, GSAP with its React integration, and Three.js. GSAP drives page reveals and desktop scroll pinning; Three.js renders a loss landscape, contour lines, and three computed gradient-descent trajectories in a dynamically loaded WebGL scene. Development packages provide TypeScript, matching type definitions, ESLint, and Next.js lint rules. Exact versions and the dependency tree are pinned in `package.json` and `package-lock.json`.

Selection accepts a nonempty file with a `.pdf` filename (case insensitive) and PDF, unspecified, or generic binary MIME type. Conflicting MIME types and empty files are rejected with a visible error; an invalid replacement preserves the previously selected file. These checks validate file metadata, not PDF contents. Content extraction and malformed-PDF handling belong to T0003. Selection causes no remote upload or AI call.

## T0005 — Gemini API server verification

Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/app/apikey). Google lists `gemini-3.1-flash-lite` as available on the Gemini API free tier; free-tier models and quotas can change, and free-tier usage may be used to improve Google products. Check the [current Gemini API pricing and tier details](https://ai.google.dev/gemini-api/docs/pricing) for your account and region.

Copy `.env.example` to `.env.local`, then set `GEMINI_API_KEY` to your key. `GEMINI_MODEL` defaults to `gemini-3.1-flash-lite`. `.env.local` is ignored by Git. Keep the key server-side: do not put it in `NEXT_PUBLIC_` variables, source files, browser forms, command arguments, screenshots, or logs. Restart the development server after changing environment variables.

POST to the fixed, no-body route below. It exists only in development, sends one fixed prompt, caps output at eight tokens, times out after 15 seconds, and does not retry. It returns only a success message or a sanitized error; it accepts no caller prompt and does not return generated text. Do not deploy it as a public provider proxy.

```sh
curl -i -X POST http://localhost:3000/api/internal/gemini-check
```

Without a key, the route returns `GEMINI_NOT_CONFIGURED`. Authentication, free-tier quota, provider outage, timeout, and other failures receive sanitized responses without raw provider details. Error mapping tests run with `npm test`.

The setup uses the App Router and plain CSS following the official [installation](https://nextjs.org/docs/app/getting-started/installation) and [ESLint configuration](https://nextjs.org/docs/app/api-reference/config/eslint) documentation. Outfit is bundled locally under the SIL Open Font License, so builds and page rendering need no external font service. See `public/fonts/Outfit-OFL.txt`; the font and license come from the [Google Fonts Outfit directory](https://github.com/google/fonts/tree/main/ofl/outfit). The earlier Geist and Helvetiker assets/licenses remain in the repository but are not loaded by this revision.

The black-and-white hero shows a real 3D loss surface with a quadrilateral grid, level contours, a marked minimum, and moving particles/trails. Each path is calculated with the analytic gradient of the same loss function; particles interpolate those steps for continuous motion. Trajectories repeat for illustration, with a slow camera-relative turn and mouse parallax. Use the fixed pause button to freeze all motion; the operating system’s reduced-motion preference also disables animation. Rendering stops while the scene is offscreen or the document is hidden. WebGL2 support is needed for the decorative scene; if initialization fails, the page content and controls remain usable. The descriptive panels and example-question carousel are illustrative landing-page interactions.

## T0011 — Supabase development setup

T0011 adds a server-side Supabase client and a fixed development-only access check. It does not store application or user data. The MVP database boundary is server-mediated: browser code has no Supabase client, privileged credentials stay in the server environment, and the check function is executable only by the Postgres `service_role`. Do not add persisted user records until their access and ownership rules are explicitly defined. Supabase secret keys map to a role that bypasses row-level security, so future server operations must perform authorization before accessing records; this foundation does not provide authentication or user isolation.

Create a Supabase project and open its SQL Editor. Run the contents of [`supabase/migrations/202610050001_supabase_foundation.sql`](supabase/migrations/202610050001_supabase_foundation.sql) once. In the project Connect dialog or API keys settings, copy the project URL and a secret API key (`sb_secret_...`). Copy `.env.example` to `.env.local`, set `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, and restart the development server. Never use a `NEXT_PUBLIC_` prefix for the secret key, commit `.env.local`, or share the key in browser code or logs.

With the development server running, call the fixed operation:

```sh
curl -i http://localhost:3000/api/internal/database-check
```

Configured access returns HTTP 200 with a success message. Missing either setting returns HTTP 503 with `SUPABASE_NOT_CONFIGURED`; a bad URL, key, missing migration, or rejected operation returns HTTP 502 with a sanitized `SUPABASE_CHECK_FAILED` response. The route accepts no database statement or caller-supplied data and returns HTTP 404 outside development. The exact manual checklist is in the [T0011 verification guide](docs/Manual_Verification_Guide.md#t0011--supabase-foundation).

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

Hand off **T0006 — Structured Question Generation** from the accepted `main` baseline. T0004 and T0005 are accepted and merged; T0006 is `READY`. Follow the [handoff template](docs/Codex_Ticket_Handoff_Template.md), and do not begin it automatically.

## MVP boundary

The first complete learning loop is T0010. Persistence and basic saved results follow in T0011–T0013. Recommendations, external paper search, vector databases, authentication, social features, adaptive curricula, and autonomous agents require separate future tickets.
