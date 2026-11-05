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

### arXiv URL-first workflow (T0025)

The dashboard now starts with an arXiv abstract, PDF, or HTML URL, including explicit versions and legacy IDs. **Analyze paper** retrieves metadata, tries HTML → conservative LaTeX source conversion → PDF.js, saves the normalized paper, and generates questions for an eligible discussion/limitations/conclusion section (otherwise Introduction or another text section). The existing four comprehension questions remain; up to three supported research proposals add a rationale, research gap, exact evidence quote, and section reference. A section without a supported gap returns no research proposals. PDF upload remains available under **Or upload a PDF**.

Before running this branch against your development Supabase project:

1. Configure the existing Supabase server and public Auth settings and `GEMINI_API_KEY` in `.env.local` using `.env.example`. No new secret is required. Keep secrets out of client variables.
2. Apply the existing prerequisite migrations, including T0024's `20261028194655_saved_paper_workspaces.sql` and `20261028194754_saved_generation_versions.sql`, then `supabase/migrations/20261105023113_arxiv_paper_ingestion.sql`. The new migration adds nullable paper metadata and a private, service-role-only network lease. It has **not** been applied to a hosted project by this task. Deploy it before deploying code that selects `paper_metadata`.
3. Run `npm ci` and `npm run dev`, sign in at `/login`, and open `/dashboard`. Try `https://arxiv.org/abs/2401.12345`. New imports generate automatically; reopening a duplicate preserves saved reading progress. Use **Generate questions for this section** or explicitly create a new question version when needed.
4. Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`. See [T0025 verification](docs/verification/T0025.md) for actual results, manual checks, and known blockers.

All app instances must use the same database for arXiv request coordination; separate deployments under your control must not use independent gates. Requests use fixed official hosts, reject redirects, time out after 15 seconds, and retry transient failures at most twice. The global lease permits only one active download, with at least three seconds between downloads; rate limiting stops the fallback chain and honors a bounded cooldown. Per-process caching retains up to 16 entries, with 24-hour version entries, 15-minute latest-version aliases, and one-minute abstract-only results. Restarting an instance clears retrieval cache; saved learning materials still use the existing persistent generation cache. Only private extracted text/metadata is saved; downloaded source archives and original arXiv PDFs are not persisted or re-served.

HTML and source extraction preserve text, equations where practical, headings, captions, tables and reference sections. They do not reproduce original layout or figure pixels; use the link back to arXiv. Source parsing accepts simple raw/gzipped TeX and regular tar files, resolves bounded local includes, rejects archive links/traversal/unsupported extensions, and never executes TeX. Custom macros, ambiguous main files, missing includes/bibliographies and unsupported markup fall back to PDF. Scanned PDFs need OCR, which is not provided. Limits: 2 MiB metadata, 10 MiB HTML, 20 MiB downloads/expanded source, 256 archive entries, 500 PDF pages, one million extracted characters, and 100,000 characters per generated section. Oversized sections are not silently truncated. If every format fails, the preview and questions are explicitly marked **abstract-only**.

The server PDF path targets the Node runtime and includes PDF.js's worker in production traces. Cloudflare-specific runtime compatibility and configured signed-in browser verification remain pending; a successful Next.js build is not a Cloudflare deployment check. Evidence quotes are checked against the supplied section, but a human still needs to assess whether each proposed research gap follows from that evidence.

Retrieval follows the [official arXiv API manual](https://info.arxiv.org/help/api/user-manual.html), [access guidance](https://info.arxiv.org/help/bulk_data.html), and [rate-limit policy](https://info.arxiv.org/help/api/tou.html). This is a user-directed paper-reading workflow, not a general scraper or bulk harvester.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm test` | Run the PDF metadata, extraction, gradient-descent, and Gemini error tests with Node’s built-in runner |
| `npm run lint` | Run ESLint; warnings fail the check |
| `npm run typecheck` | Generate Next.js route types and run strict TypeScript checks |
| `npm run build` | Create the production build |
| `npm start` | Serve the production build after building |
| `npm run build:cloudflare` | Build the Next.js app for Cloudflare Workers |
| `npm run preview:cloudflare` | Build and preview the Worker locally |
| `npm run deploy:cloudflare` | Deploy the previously built Worker with Wrangler |

Use the [T0002 manual checklist](docs/verification/T0002.md) for selection behavior and the [T0001 manual checklist](docs/verification/T0001.md) for the landing page. The runtime packages are Next.js, React, React DOM, GSAP with its React integration, and Three.js. GSAP drives page reveals and desktop scroll pinning; Three.js renders a loss landscape, contour lines, and three computed gradient-descent trajectories in a dynamically loaded WebGL scene. Development packages provide TypeScript, matching type definitions, ESLint, and Next.js lint rules. Exact versions and the dependency tree are pinned in `package.json` and `package-lock.json`.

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

## T0014 — Cloudflare Workers deployment

The app has a Cloudflare Workers build through OpenNext alongside its standard Next.js commands. See [the deployment guide](docs/Deployment.md) for the existing Worker setup, restricted Access configuration, server-side runtime variables, production smoke checks, and rollback steps. Workers Builds settings and production secrets must be configured in the existing Cloudflare project; the guide records the settings and checks that still require the Cloudflare dashboard.

The black-and-white hero shows a real 3D loss surface with a quadrilateral grid, level contours, a marked minimum, and moving particles/trails. Each path is calculated with the analytic gradient of the same loss function; particles interpolate those steps for continuous motion. Trajectories repeat for illustration, with a slow camera-relative turn and mouse parallax. Use the fixed pause button to freeze all motion; the operating system’s reduced-motion preference also disables animation. Rendering stops while the scene is offscreen or the document is hidden. WebGL2 support is needed for the decorative scene; if initialization fails, the page content and controls remain usable. The descriptive panels and example-question carousel are illustrative landing-page interactions.

## T0011 — Supabase development setup

T0011 adds a server-side Supabase client and a fixed development-only access check. T0012 adds server-mediated question-attempt storage. T0017 adds a separate browser Auth client that uses only the public project URL and publishable key. Privileged credentials stay in the server environment. Supabase secret keys map to a role that bypasses row-level security, so each server attempt operation applies an explicit ownership filter before reading or writing rows.

Create a Supabase project and open its SQL Editor. Run the contents of [`supabase/migrations/202610050001_supabase_foundation.sql`](supabase/migrations/202610050001_supabase_foundation.sql), then [`supabase/migrations/202610050002_question_attempts.sql`](supabase/migrations/202610050002_question_attempts.sql), then [`supabase/migrations/202610200001_account_owned_attempts.sql`](supabase/migrations/202610200001_account_owned_attempts.sql), once each and in order. For an existing project, apply only migrations it has not already received. In the project Connect dialog or API keys settings, copy the project URL and a secret API key (`sb_secret_...`). Copy `.env.example` to `.env.local`, set `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, and restart the development server. Never use a `NEXT_PUBLIC_` prefix for the secret key, commit `.env.local`, or share the key in browser code or logs.

With the development server running, call the fixed operation:

```sh
curl -i http://localhost:3000/api/internal/database-check
```

Under T0018, a signed-out request is denied before this check runs. From a signed-in development browser session, configured access returns HTTP 200 with a success message. Missing either database setting returns HTTP 503 with `SUPABASE_NOT_CONFIGURED`; a bad URL, key, missing migration, or rejected operation returns HTTP 502 with a sanitized `SUPABASE_CHECK_FAILED` response. The route accepts no database statement or caller-supplied data and returns HTTP 404 outside development. The historical T0011 checks are in the [verification guide](docs/verification/T0011.md).

## T0012 — Saved question attempts

T0012 created a random 256-bit browser-profile capability in an `HttpOnly`, `SameSite=Strict` cookie. The server stored only its SHA-256 hash as the owner key. This was the historical browser-scoped access model, before T0020 added account ownership. Existing unclaimed rows and cookies remain intact.

After migrations are applied and the development server is configured, completing a grade saves its question, answer, grading result, paper content digest and filename, section reference, and database timestamp. A visible save failure means the grade is not persisted and can be retried. Follow the historical controlled database failure steps in the [T0012 verification guide](docs/verification/T0012.md).

## T0017 — Optional email and password accounts

The login screen is at `/login`. T0017 introduced optional accounts; T0018 requires one for `/dashboard` and its service endpoints. Neither auth ticket moved the older browser-profile attempts; T0020 adds a separate explicit claim for those rows.

In the existing Supabase project, enable email/password in **Authentication → Providers → Email** and decide whether email confirmation is required. In **Authentication → URL Configuration**, allow the exact local callback for the hostname and port you use (for example, `http://localhost:3001/auth/confirm`) and the corresponding production `/auth/confirm` URL. For password recovery, also allow that callback with `?flow=recovery` on each origin. Set the Site URL to the production origin. For confirmation-enabled projects, change the **Confirm signup** email template link to use the token hash, for example:

```html
<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Confirm your email</a>
```

The app supplies the current origin's `/auth/confirm` as `emailRedirectTo` during sign-up. That callback verifies the one-time token and returns to `/dashboard`; a missing or invalid token returns to `/login` with a safe message. Keep callback URLs narrowly allowlisted in Supabase. Supabase's default test email service is rate limited, so a production rollout needs an appropriate email sender and a real confirmation check.

Copy the project URL and its **publishable** key from the project's Connect/API Keys screen into `.env.local` as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, then restart the dev server. These values are intentionally browser-visible and are separate from the server-only `SUPABASE_SECRET_KEY`. Never place the secret key in a `NEXT_PUBLIC_` variable. The public variables are embedded in browser assets at build time; set them in the Cloudflare **build** environment before building the Worker. See [Deployment.md](docs/Deployment.md) and the [T0017 verification checklist](docs/verification/T0017.md).

## T0018 — Required login

The landing page, login/sign-up page, and confirmation callback remain public. Opening `/dashboard` without a valid Supabase session redirects to `/login`; direct calls to learning, attempt, and development-only check endpoints require a server-verified user. Missing Auth configuration denies access, so set both public Auth variables in the local and deployment build environments. Login persists across reloads; signing out returns to login. A Supabase Auth outage produces a safe, retryable error. Follow the [T0018 verification checklist](docs/verification/T0018.md).

## T0020 — Account-owned saved attempts

New attempts are saved with the server-verified Supabase Auth user ID and are available wherever that account signs in. The server still uses the secret key, so each attempt read, insert, and legacy claim explicitly uses the verified user ID. The table keeps RLS enabled and denies direct Data API table access to `PUBLIC`, `anon`, and `authenticated`. The account owner ID is a foreign key to `auth.users`; a database index supports owner-filtered results.

Older unclaimed attempts stay under their browser-profile hash and are hidden from normal account results. In the original browser profile, the dashboard offers **Claim older attempts for my account** only when its legacy cookie matches unclaimed rows. Claiming is voluntary and moves all matching rows to the signed-in account without changing their question, answer, grade, paper, or timestamp. The old cookie proves possession of that browser profile, not who originally saved each attempt: another person using the profile could claim its unclaimed rows. Once claimed, the cookie cannot retrieve or reclaim them for another account. Losing the cookie before claiming leaves those rows inaccessible through the app. See the [T0020 verification checklist](docs/verification/T0020.md).

The login page also offers **Forgot your password?**. The recovery email returns through `/auth/confirm?flow=recovery`, then opens the new-password form. Open the email link once in the same browser and device where the reset was requested so Supabase can verify the PKCE flow. The form sends only the new password to Supabase Auth. The default Supabase email sender is rate limited and its one-time links can be consumed by email security scanners; use a production email setup for a reliable rollout.

## Start here

- [Repository rules](AGENTS.md)
- [MVP technical design](docs/MVP_Technical_Design.md)
- [Ticket roadmap](docs/Tickets.md)
- [Current repository state](docs/Repo_Current_State.md)
- [Manual verification guide](docs/Manual_Verification_Guide.md) and [per-ticket verification files](docs/verification/)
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

Hand off **T0012 — Save Question Attempts** from the accepted `main` baseline. T0011 is accepted and merged; T0012 is `READY`. Follow the [handoff template](docs/Codex_Ticket_Handoff_Template.md), and do not begin it automatically.

## MVP boundary

The first complete learning loop is T0010. Persistence and basic saved results follow in T0011–T0013. Recommendations, external paper search, vector databases, authentication, social features, adaptive curricula, and autonomous agents require separate future tickets.
