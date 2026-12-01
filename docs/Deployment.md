# Vercel deployment

## Current production (2026-11-17)

This section supersedes the 2026-10-21 table below, which is kept as history.

- **Addresses.** The main production address is **`https://hugrpt.com`**.
  - `https://www.hugrpt.com` redirects there with a 308, keeping the path.
  - `https://hugrpt.vercel.app` still serves the same Production deployment.
  - `research-paper-tutor.vercel.app` no longer exists (404).
- **DNS (Cloudflare, registrar and nameservers).**
  - `@` and `www` are CNAMEs to `592756abc399e0fe.vercel-dns-017.com`, DNS only; Cloudflare flattens the apex.
  - The Let's Encrypt certificate was issued by Vercel.
  - The Resend email records for `mail.hugrpt.com` and DMARC are separate (see `docs/verification/T0022.md`).
- **Access.** Vercel Deployment Protection is **Standard Protection**: production domains are public, and preview and branch URLs require Vercel sign-in. Use of the app is invite-only through `BETA_ALLOWED_EMAILS` (T0080).
- **Supabase Auth.**
  - The Site URL is `https://hugrpt.com/`.
  - The redirect allowlist includes `/auth/confirm` and `/auth/confirm?flow=recovery` on both `hugrpt.com` and `hugrpt.vercel.app`, plus older entries pending cleanup.
  - **Dashboard pitfall:** saving redirect URLs on the URL Configuration page can show, and on 2026-11-17 apparently re-saved, a stale Site URL. After changing either setting, reload the page and confirm both before trusting them.

## Search discoverability

The app serves `/robots.txt`, `/sitemap.xml`, `/llms.txt`, and a link-preview image at `/opengraph-image`. Every page declares `https://hugrpt.com` as its canonical address, so `www.hugrpt.com` and `hugrpt.vercel.app` are not indexed as duplicates. The home page carries schema.org JSON-LD. Three static guide pages (`/how-to-read-a-research-paper`, `/how-to-understand-an-arxiv-paper` and `/how-it-works`) carry schema.org `Article` markup and are listed in the sitemap. Add a guide by adding an entry to `CONTENT_PAGES` and a matching route. `/dashboard`, `/api/`, and `/auth/` are disallowed for crawlers, and the dashboard layout also sends `noindex`. The shared values live in `src/lib/site.ts`.

Owner steps after this is deployed. Code cannot do these.

1. In [Google Search Console](https://search.google.com/search-console), add a **Domain** property for `hugrpt.com`. Copy the TXT record it gives you into Cloudflare DNS for `@`, then click Verify. A Domain property covers `www` and all paths.
2. Under **Sitemaps**, submit the full address `https://hugrpt.com/sitemap.xml`. A Domain property rejects a bare `sitemap.xml`. "Couldn't fetch" right after submitting is normal.
3. Under **URL Inspection**, enter `https://hugrpt.com/` and choose **Request indexing**.
4. In [Bing Webmaster Tools](https://www.bing.com/webmasters), import the site from Search Console. Bing's index also feeds several AI answer engines.
5. Check the link preview with a social-card debugger, such as the LinkedIn Post Inspector.

A Google Business Profile is meant for businesses with a physical location or service area. HUGRPT is web-only, so it is not eligible.

## Deployment record

T0019 changes the intended host to Vercel. The first Git push unexpectedly became the new project's first Production deployment, even though Production branch tracking is `main`. Vercel documents that a new project's first deployment is marked Production. This deployment is restricted to Vercel team members while acceptance checks remain open. It is **not** a release of the reviewed `main` revision.

| Item | Observed value |
| --- | --- |
| Vercel account and project | `andrew-does-stuff/research-paper-tutor`, connected to `Andrewngn2/research-paper-tutor` |
| Production URL and access mode | `https://research-paper-tutor.vercel.app`; Vercel Authentication set to **All Deployments** on 2026-10-21. An unauthenticated HEAD request returned 302 to Vercel sign-in. |
| Deployed Git commit on `main` | None yet. First Production deployment `3LmmPPrknm9maz8vm5znSqdu8xp3` is ticket-branch commit `f36a778`, not accepted `main`. |
| Preview protection | Preview deployment `5Qny2kC4RmUD9jw6witjXdRhuTTV` of `f36a778` built successfully; unauthenticated HEAD returned 302 to Vercel sign-in. Preview has no Supabase/Gemini variables and was not used for a signed-in learning flow. |
| Production protection or public landing page | All deployments restricted to Vercel team members during testing. |
| Supabase project and migration/grant check | Existing `Exposure` project host `bkkoqjznnnxoybfrsssy.supabase.co` observed in dashboard and Vercel request logs. Read-only production SQL showed `question_attempts` RLS enabled, zero policies, no `anon`/`authenticated` SELECT grants, intended `service_role` table privileges and `verify_database_access()` EXECUTE, and five existing rows. The T0020 `owner_user_id` column is absent. No migration was run. |
| Auth callback and recovery URLs | With owner approval on 2026-10-21, set Site URL to `https://research-paper-tutor.vercel.app/` and added exact `/auth/confirm` and `/auth/confirm?flow=recovery` URLs. Dashboard showed eight redirects; live email callback still pending. |
| Environment variables, by name and scope only | Production lists `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `GEMINI_API_KEY` (Secret). The owner added `GEMINI_API_KEY` after the first deployment; Production was rebuilt as `5q2DqAT29YHhwuxbvfn1bnFWpQBo`. Values and Supabase project matching were not inspected. Preview has no project variables. |
| Known-good rollback deployment and exercise | On 2026-10-21, rolled back from `5q2DqAT29YHhwuxbvfn1bnFWpQBo` to initial deployment `3LmmPPrknm9maz8vm5znSqdu8xp3`, checked `/` and signed-out `/dashboard`, then undid rollback to restore `5q2DqAT29YHhwuxbvfn1bnFWpQBo`. Both builds use the same source commit but different build-time environment; this verifies alias/configuration rollback, not recovery from a code regression. |
| Live learning-flow result | Signed-in sample PDF extraction succeeded (seven sections). Guide generation returned 502 for Front matter and Abstract; Vercel recorded outbound Gemini calls. A local request using the same owner-provided key returned Gemini HTTP 402 `RESOURCE_EXHAUSTED`: Prepay credits are depleted. The full flow remains blocked until the Gemini project's billing state is restored and the flow passes live verification. |

The source repository is `Andrewngn2/research-paper-tutor`. The configured production branch is `main`. As of 2026-10-21, local `main` contains accepted work that has not been pushed to `origin/main`. **Do not treat the current Production deployment as a reviewed `main` release.** The existing Cloudflare project also watches remote `main`; coordinate disabling or disconnecting that build before pushing accepted commits to GitHub for Vercel. Vercel's first-deployment behavior placed the ticket branch in Production, so keep All Deployments protection enabled until the release gate passes.

## Project and build settings

1. In the owner's chosen Vercel account, import `Andrewngn2/research-paper-tutor` as a new project. Set the root directory to the repository root, framework to **Next.js**, production branch to **main**, install command to `npm ci`, and build command to `npm run build`. No OpenNext adapter is used for Vercel. Before the import's first deployment, account for the fact that remote `main` currently lacks accepted local commits.
2. Set the project Node.js version to **24.x**. `package.json` also constrains Node.js to major 24 and npm to major 11. Confirm the actual build log reports Node 24 and npm 11. Keep Fluid Compute enabled so the AI routes' duration settings fit the plan. The route limits are 180 seconds for questions (up to three 45-second provider calls and 2.4 seconds of retry delays), 120 seconds for guides (up to two 45-second calls), and 90 seconds for grading (one 45-second call). Check the effective duration in the deployed function settings and logs; a build alone cannot verify it.
3. Enable **Standard Protection** with Vercel Authentication for preview and generated deployment URLs. Before testing any preview, verify it requires an authorized Vercel account. Vercel Authentication grants project access, so it is not a practical account system for ordinary pilot users. Decide whether the production landing page is publicly reachable or whether **All Deployments** protection is needed during pre-invitation testing; document the chosen mode above. Application `/dashboard` and learning APIs still require Supabase login. Do not invite pilot users until the later readiness tickets pass.

Current platform references: [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [function duration](https://vercel.com/docs/functions/configuring-functions/duration), and [deployment protection](https://vercel.com/changelog/protect-production-deployments-for-free-on-every-plan).

## Environment and Supabase settings

Add these variables in Vercel **Project Settings → Environment Variables**. Scope Production and Preview values explicitly; preview may use a separate test Supabase/Gemini project. Do not copy production secrets into preview by default. Change a value in Vercel, then create a fresh deployment; existing deployments retain their build-time public values. Never put keys in Git, command arguments, logs, screenshots, or this record.

| Variable | Exposure | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Server only | Gemini generation and grading |
| `SUPABASE_URL` | Server only | Supabase server client |
| `SUPABASE_SECRET_KEY` | Server only | Privileged attempt storage; never `NEXT_PUBLIC_` |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser build | Supabase Auth URL; use the matching project |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser build | Supabase Auth publishable key |
| `GEMINI_MODEL` | Server only, optional | Overrides the default Gemini model |

If Gemini returns `GEMINI_BILLING_REQUIRED`, check the linked project's status and Prepay balance in Google AI Studio. A retry will not succeed while that project's balance is empty. The app does not manage payments or switch projects automatically. See [Gemini billing guidance](https://ai.google.dev/gemini-api/docs/billing).

Check that `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL` point to the same intended project for each environment. In the existing Supabase project, inspect migration history and table/grant state before applying any migration. Do not rerun the accepted table migration. Verify `public.question_attempts` has RLS enabled; the table has only the intended `service_role` application grants and no `PUBLIC`, `anon`, or `authenticated` grants; and `service_role` can execute `public.verify_database_access()`. The app's server code currently filters attempts by the browser-profile capability hash. Never expose the secret key to the browser to make a database request work.

After obtaining the exact production URL, add `https://<production-host>/auth/confirm` and `https://<production-host>/auth/confirm?flow=recovery` to **Supabase Authentication → URL Configuration → Redirect URLs**. Set **Site URL** to the production origin. Keep local and protected preview callbacks narrow; add an exact preview callback only when that preview's Auth flow is being tested. The existing confirmation email template must use the `{{ .RedirectTo }}` token-hash link shown in [README.md](../README.md#t0017--optional-email-and-password-accounts). Test the link in the same browser that requested it. Production SMTP and deliverability are T0022, not part of this host switch. See [Supabase redirect guidance](https://supabase.com/docs/guides/auth/redirect-urls).

## Release sequence

1. Run the local checks below on the reviewed ticket branch and review the diff. Confirm the Vercel project, environment scopes, preview protection, production access mode, Supabase target, and exact URL.
2. If the historical Cloudflare Workers project is still connected to GitHub, disconnect its Git builds (the Worker configuration was removed in T0094). Do not delete the Cloudflare account, which hosts DNS.
3. After ticket review and authorized merge, push the reviewed `main` revision to GitHub. Confirm `origin/main` equals the reviewed commit, then verify the Vercel deployment's source commit matches it. A local commit hash or preview deployment is not proof that production has the reviewed code.
4. Copy the production URL from Vercel, record the deployed commit and environment above, update the exact Supabase callback allowlist, and create a fresh deployment if settings changed. Run all live checks below before sharing the URL.

## Local and live checks

Use Node.js 24 and npm 11:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
git diff --check
```

At the copied Vercel URL, confirm the documented landing-page access mode. Signed out, `/dashboard` must redirect to `/login`; direct learning API requests must return `401 AUTH_REQUIRED` with `Cache-Control: private, no-store`. Sign up/confirm or sign in, then use `fixtures/papers/sample-paper.pdf` to extract text locally, generate a guide and four questions, submit an answer, see feedback, save an attempt, reload, and see it in saved results. A separate browser profile must not read that profile's attempt, even when signed into the same account (the T0020 migration changes this later). Confirm `GET /api/internal/database-check` and `POST /api/internal/gemini-check` return 404 on production. Check safe provider/database failure responses and the browser console. Inspect Vercel function logs for errors without copying paper text, answers, tokens, or key values into reports. Record software behavior separately from the educational quality of generated content in [Manual_Verification_Guide.md](Manual_Verification_Guide.md#t0019--deploy-and-verify-on-vercel).

## Continuous integration

`.github/workflows/ci.yml` runs `npm ci`, then `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` on Node 24 for every push, on pull requests from forks, and on demand (**Actions → CI → Run workflow**). Pull requests from branches in this repository reuse the push run on their head commit, so each commit is checked once; the repository is private and Actions minutes count against the plan. A newer push to the same branch cancels the older run. No secrets are needed: the unit tests stub every network call and the build reads no Supabase or Gemini keys (rehearsed in a clean copy with no `.env` files on 2026-11-20).

To make the check required (owner, in GitHub): **Settings → Branches → Add branch ruleset** (or classic branch protection) for `main`, turn on **Require status checks to pass**, and add **Lint, typecheck, test, build**. The check appears in that list only after the workflow has run once on a branch. Vercel's preview deployment stays a separate check.



Record a known-good **previous production deployment** first. In Vercel's production deployment tile, choose **Instant Rollback**, inspect the listed source and target deployments and domains, and confirm. Recheck `/`, signed-out `/dashboard`, and a signed-in API/learning request on the production URL. On Hobby, Instant Rollback can target only the immediately previous production deployment; on higher plans more previously aliased production deployments may be eligible. A preview that was never production is not a rollback target. Vercel rollback restores the previous deployment and its build-time configuration; it does not reverse Supabase data, provider settings, or migrations. After the exercise, use **Undo Rollback** to promote the reviewed deployment and restore automatic production-domain assignment, then rerun smoke checks. See [Vercel Instant Rollback](https://vercel.com/docs/instant-rollback).

## Historical Cloudflare setup

T0014 deployed to Cloudflare Workers with `open-next.config.ts`, `wrangler.jsonc` and three `*:cloudflare` scripts. Production moved to Vercel, and T0094 (2026-11-30) removed those files, the scripts and the `@opennextjs/cloudflare` and `wrangler` packages. `docs/verification/T0014.md` records how it worked. DNS for `hugrpt.com` is still hosted at Cloudflare (above). If the old Cloudflare Workers project still builds from GitHub, its builds now fail harmlessly; disconnect its Git integration in the Cloudflare dashboard.
