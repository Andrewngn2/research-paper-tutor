# MVP deployment

## Target

- **Host:** Cloudflare Workers, existing Worker `research-paper-tutor`.
- **Source:** `Andrewngn2/research-paper-tutor`, production branch `main`.
- **First URL:** expected from the current dashboard as `https://research-paper-tutor.andrewngn2.workers.dev`; confirm by copying the Worker URL from **Settings → Domains & Routes** when enabling it.
- **Access:** restricted pilot. Protect the Worker and preview URLs with a Cloudflare Access self-hosted application and an allow policy for the pilot users before enabling or sharing either URL. `workers.dev` is otherwise public.
- **Build environment:** Node.js 24 and npm 11 as pinned by `.nvmrc` and `package.json`.
- **Request runtime:** Cloudflare Workers (workerd), with Node.js compatibility APIs enabled. This is not a Node.js 24 server; Workers implements a supported subset of Node APIs. The app’s existing `node:crypto`, `process.env`, and route-handler needs were checked in a local Worker preview. If future server code needs unsupported Node behavior, reassess the host before adding it.

The existing Worker already has the `ASSETS`, `IMAGES`, and `WORKER_SELF_REFERENCE` bindings used by the OpenNext Cloudflare setup. The repository configuration preserves those names. OpenNext packages the normal Next.js build for the Workers Node compatibility runtime; it does not make Workers a full Node.js server.

## One-time setup in the existing Cloudflare project

1. Open **Workers & Pages → research-paper-tutor → Settings → Builds**. Confirm the connected GitHub repository is `Andrewngn2/research-paper-tutor`, the production branch is `main`, and the root directory is the repository root. Set **Build command** to `npm run build:cloudflare` and **Deploy command** to `npm run deploy:cloudflare`. Do not leave the default Wrangler deploy command in place.
2. In **Settings → Variables & Secrets**, add `GEMINI_API_KEY` as a secret and `SUPABASE_SECRET_KEY` as a secret. Add `SUPABASE_URL` as a server-side text variable. Add optional `GEMINI_MODEL` only if selecting a model other than the app default. Keep these server-side names unprefixed (never `NEXT_PUBLIC_`). Add values directly in Cloudflare; never put values in Git, build logs, or support messages. Configure the equivalent runtime variables for preview deployments before using a preview URL.

   T0018 requires email/password login for the learning service. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the Worker **build environment** before `npm run build:cloudflare`; these are public browser values. Keep `SUPABASE_SECRET_KEY` server-only and unprefixed. A build without the public Auth settings denies dashboard and API access and shows an account-configuration message on `/login`. Add the local and production `/auth/confirm` URLs to the existing Supabase project's Auth redirect allowlist and configure the confirmation email template as described in `README.md`. Changing public build values requires a new build.
3. Confirm the existing Supabase project is the intended target and inspect its SQL Editor before changing anything. If either accepted migration is absent, apply `202610050001_supabase_foundation.sql` followed by `202610050002_question_attempts.sql` once each. Do not rerun the non-idempotent table migration on a database where the table already exists. Verify the resulting setup with:

   ```sql
   SELECT schemaname, tablename, rowsecurity
   FROM pg_tables
   WHERE schemaname = 'public' AND tablename = 'question_attempts';

   SELECT grantee, privilege_type
   FROM information_schema.role_table_grants
   WHERE table_schema = 'public' AND table_name = 'question_attempts'
   ORDER BY grantee, privilege_type;

   SELECT has_function_privilege(
     'service_role', 'public.verify_database_access()', 'EXECUTE'
   );
   ```

   Expect RLS enabled, SELECT/INSERT granted to `service_role`, no application table grants to `PUBLIC`, `anon`, or `authenticated`, and the function privilege check to return true. The accepted app code also filters every attempt operation by the hash of the browser’s `attempt_owner` cookie.
4. Create a Cloudflare Access application for this Worker’s `workers.dev` hostname. Add an allow policy only for intended pilot identities. Protect branch/preview URLs too. Confirm the Access login and allow policy work before enabling the production `workers.dev` route or sharing its URL.
5. After the reviewed T0014 change is merged to `main`, Workers Builds will build and deploy when a watched commit lands. Record the deployed version and copy the URL from **Settings → Domains & Routes**. This ticket’s implementation branch must not be used as the production build branch.

Cloudflare Build settings are account-side settings and are not represented by a repository workflow file. The existing dashboard currently reports manual deployments; verify the build integration and settings above rather than assuming that a Git connection alone deploys commits.

## Local checks and manual deploy

Use Node.js 24 and npm 11. `npm ci` installs the pinned toolchain.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run build:cloudflare
npm run preview:cloudflare
```

`preview:cloudflare` starts a local Worker preview. Set development values through `.dev.vars` if you need to exercise Gemini or Supabase. Do not commit `.dev.vars` or pass secrets on a command line. For a direct deploy from an authorized checkout, authenticate Wrangler, run `npm run build:cloudflare`, then `npm run deploy:cloudflare`. Check the target Worker and its Access policy before deploying.

## Rollback

In Cloudflare, open **Workers & Pages → research-paper-tutor → Deployments**, select the last known-good version, and roll back/promote it to production. Confirm the current version and repeat the public smoke checks below. A rollback changes Worker code/version routing; it does not revert database migrations or secrets. No schema change is part of T0014, and the accepted migrations are additive and remain in place.

## Live smoke checks

Run these after the first reviewed deployment, with Access enabled:

1. Open the copied `workers.dev` URL as an allowed pilot user; confirm Cloudflare Access gates an unauthenticated visitor and the landing page renders after Access sign-in. Without a Supabase session, confirm `/dashboard` redirects to `/login` and direct learning API requests return `401`.
2. Sign in through Supabase Auth. Select the committed sample paper, extract it in the browser, generate a section guide and questions, submit an answer, and confirm feedback appears.
3. Confirm the saved attempt appears after reload and in paper results. Test a separate browser profile and confirm it cannot read the first profile’s attempt.
4. Confirm expected request routes succeed: `GET /`, `GET /api/attempts`, `POST /api/guides`, `POST /api/questions`, `POST /api/grade`, and the attempt save request. The development-only `GET /api/internal/database-check` and `POST /api/internal/gemini-check` routes should return 404 in production.
5. In a controlled maintenance window, test missing or invalid service configuration; verify safe error responses contain no key, provider, SQL, or database details. Restore the correct settings immediately.
6. Exercise the documented rollback and confirm the known-good build serves the landing page and API routes again.

Record actual observations and remaining manual checks in the ticket's file under `docs/verification/`. Do not record API keys, attempt answers, or unpublished paper content.
