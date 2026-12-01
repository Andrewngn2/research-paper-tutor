# HUGRPT: Research Paper Tutor

HUGRPT helps students learn from research papers one section at a time. You paste an arXiv link (or upload a PDF). The app splits the paper into units, teaches each unit's key ideas, asks you to explain them in your own words, and grades your answers against what the paper actually says. Progress, results and a paper library are saved to your account.

Production runs at [hugrpt.com](https://hugrpt.com). It is an invite-only beta: only emails in `BETA_ALLOWED_EMAILS` can use the dashboard.

**Stack:** Next.js 16 (App Router), React 19, strict TypeScript, Zod, Supabase (Auth, Postgres, Storage), the Gemini API, hosted on Vercel.

## First-time setup

1. **Node.js 24 and npm 11.** The exact version is in `.nvmrc`. With nvm, run `nvm install && nvm use`.
2. **Install:** `npm ci`.
3. **Environment:** `cp .env.example .env.local`, then fill in the values. `.env.example` explains each one. In short:

   | Purpose | Variables | Needed for |
   | --- | --- | --- |
   | AI | `GEMINI_API_KEY`; `GEMINI_MODEL` (optional, defaults to `gemini-3.1-flash-lite`) | lessons, questions, grading, research answers |
   | AI spending limits | `AI_ACCOUNT_MINUTE_LIMIT`, `AI_ACCOUNT_DAY_LIMIT`, `AI_PROJECT_MINUTE_LIMIT`, `AI_PROJECT_DAY_LIMIT`; optional `AI_USAGE_PAUSED`, `AI_EMBED_MINUTE_LIMIT`, `AI_EMBED_DAY_LIMIT` | AI routes refuse to call Gemini until the four limits are set |
   | Database (server only) | `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | saving papers, progress and results |
   | Sign-in (public) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `/login` and the dashboard |
   | Beta access | `BETA_ALLOWED_EMAILS` (left unset locally, everyone may sign in); optional `BETA_FEEDBACK_URL` | who may use the app |
   | Research workspace | `RESEARCH_WORKSPACE_ENABLED=true` | `/dashboard/research` (off otherwise) |
   | Background ingestion | `INGESTION_HMAC_SECRET`, `CRON_SECRET` (32+ characters each) | research paper ingestion and the daily sweep |

   Never put a secret in a `NEXT_PUBLIC_` variable. `.env.local` is ignored by Git.
4. **Database:** in a Supabase project you control (use a development project, not production), apply every file in `supabase/migrations/` in filename order, for example by pasting each one into the SQL Editor. In **Authentication**, enable email/password sign-in and allow these redirect URLs: `http://localhost:3000/auth/confirm` and `http://localhost:3000/auth/confirm?flow=recovery`.
5. **Run:** `npm run dev`, open [http://localhost:3000](http://localhost:3000), and sign in at `/login`.

The landing page and the guide pages work with no keys at all.

## Daily commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server on port 3000 |
| `npm run check` | Run every check in order (lint, typecheck, tests, production build) and stop at the first failure |
| `npm run lint` | ESLint; any warning fails |
| `npm run typecheck` | Generate Next.js route types, then strict `tsc` |
| `npm test` | Unit tests with Node's built-in runner (no network; every external call is stubbed) |
| `npm run build` / `npm start` | Production build, then serve it locally |

## Before you merge

1. Run `npm run check`. GitHub Actions runs the same four checks on every push (`.github/workflows/ci.yml`).
2. Work one ticket at a time on its `codex/<ticket>-…` branch, as `AGENTS.md` describes. Record manual checks in `docs/verification/<ticket>.md`.
3. If the change adds a migration, apply it to the production Supabase project **before** deploying code that needs it.

## Deploying

- Pushing to `main` on GitHub deploys to Vercel Production (hugrpt.com). Other branches get protected preview URLs.
- Runtime settings live in the Vercel project's environment variables. Changing one takes effect only after a new deployment.
- To undo a bad release, use Vercel's **Instant Rollback** on the previous production deployment. It does not undo database migrations.
- The full checklist, smoke checks and current production settings are in [docs/Deployment.md](docs/Deployment.md).

## Keeping dependencies current

Dependabot (`.github/dependabot.yml`) opens a weekly pull request that groups minor and patch npm updates, and a monthly one for GitHub Actions. Security fixes arrive as their own pull requests once **Dependabot alerts** and **Dependabot security updates** are turned on in the GitHub repository settings (Settings → Code security). CI runs on each one; merge it when CI is green, after a quick look at the changelog for anything user-facing.

## Where things are

| Path | Contents |
| --- | --- |
| `src/app` | Pages, layouts and API route handlers (`src/app/api`) |
| `src/components` | React components and their CSS modules |
| `src/lib` | Domain logic, AI calls (`gemini.ts`), Supabase stores, validation schemas |
| `src/proxy.ts` | Session refresh and the cross-site write check for `/dashboard` and `/api` |
| `tests` | Unit tests (`*.test.mts`) |
| `supabase/migrations` | Database schema, in apply order |
| `scripts/eval` | The research-retrieval evaluation harness |
| `docs` | Tickets, design, verification records, follow-ups |

## Docs

- [Repository rules](AGENTS.md): read this before changing code.
- [Tickets](docs/Tickets.md) and [known issues and follow-ups](docs/Known_Issues_And_Followups.md).
- [Current repository state](docs/Repo_Current_State.md) and [MVP technical design](docs/MVP_Technical_Design.md).
- [Deployment](docs/Deployment.md), [AI usage controls](docs/AI_Usage_Controls.md) and the [manual verification guide](docs/Manual_Verification_Guide.md).
- [Older README notes](docs/archive/README_History.md): per-ticket setup history (T0001–T0025).

## Troubleshooting

- **AI calls fail with `GEMINI_NOT_CONFIGURED` or a usage-limit error:** set `GEMINI_API_KEY` and the four `AI_*_LIMIT` values, then restart `npm run dev`.
- **Check the Gemini key or the database connection:** in development only, `curl -i -X POST http://localhost:3000/api/internal/gemini-check`, or open `/api/internal/database-check` while signed in. Both return 404 in production.
- **Signed in but told the account is "not on the invite list":** the deployment sets `BETA_ALLOWED_EMAILS` and your email is not in it.
