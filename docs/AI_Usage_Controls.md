# T0021 AI usage controls

The three learning APIs reserve a database slot before **each** Gemini call. This includes question-generation retries and a second guide call when validation fails. A verified Supabase Auth user ID is the account key. The shared `public.reserve_ai_usage` function counts per-account and project calls in fixed one-minute windows and in days that reset at midnight Pacific time. It holds a short Postgres transaction lock while checking and incrementing all four counters, so Vercel instances use one atomic decision. Counters contain only user IDs, window timestamps, and counts; they do not contain paper text, answers, or prompts.

## Required setup before enabling AI

1. Inspect the actual project and the configured `GEMINI_MODEL` in [AI Studio active rate limits](https://aistudio.google.com/). Record its requests per minute, input tokens per minute, and requests per day, plus the usage tier. Google [applies limits per project](https://ai.google.dev/gemini-api/docs/rate-limits) and says actual values vary. The present project values have **not** been observed. Account for up to three calls for question generation, two for a guide, and one for each graded answer. The existing section schema permits up to 100,000 characters; call-count controls do not enforce a token-per-minute quota. Reduce configured traffic or section size if the measured TPM budget requires it.
2. Apply `supabase/migrations/202610210001_ai_usage_limits.sql` once to a **non-production** project first. Inspect the function, grants, and RLS in that database before applying it to the existing project. The migration has not been applied by this branch.
3. After measuring quota and expected pilot use, set `AI_ACCOUNT_MINUTE_LIMIT`, `AI_ACCOUNT_DAY_LIMIT`, `AI_PROJECT_MINUTE_LIMIT`, and `AI_PROJECT_DAY_LIMIT` as server-only Vercel values. Choose the project limits below the observed provider RPM/day allowance with room for other clients of the same Gemini project. Set account limits to permit a normal section, including four grade calls and possible retries. Do not prefix these variables with `NEXT_PUBLIC_`. Missing or invalid values stop all three AI routes with a safe 503. Redeploy after changes. `AI_USAGE_PAUSED=true` immediately pauses AI calls on the next deployment or configuration refresh.
4. If using a paid Gemini tier, configure a [project monthly spend cap](https://ai.google.dev/gemini-api/docs/billing#project-spend-caps) in AI Studio, and record the amount and owner. Google notes this feature is experimental and billing signals can lag by about ten minutes, so it is not an exact hard cap. On a free tier, record the tier and confirm no paid billing is linked. The project cap and tier have **not** been verified or changed here.
5. Check the Vercel team's [usage dashboard and notifications](https://vercel.com/docs/pricing/manage-and-optimize-usage). On a Pro team, an Owner/Billing member can configure [Spend Management](https://vercel.com/docs/spend-management) notifications and a pause action. Record the selected threshold and recipients. Vercel team settings have **not** been changed by this branch.

The project owner should review Gemini Usage and Vercel Usage at least daily during the pilot. During a cost or quota incident, set `AI_USAGE_PAUSED=true`, redeploy, confirm all three learning APIs return safe 503 without provider calls, and inspect the usage dashboards. For immediate traffic isolation, keep Vercel deployment protection enabled. Resume only after identifying the cause and setting reviewed limits.

## Verification

With a disposable non-production Supabase project and two test accounts, use low temporary values (for example account minute 2, account day 3, project minute 3, project day 4). Send three valid authenticated requests concurrently from separate app instances under one account. Exactly two may reserve slots; the rest must return HTTP 429, `Retry-After`, and `AI_USAGE_LIMIT_REACHED`, with no rejected Gemini request. A second account gets its own account allowance, subject to the shared project limit. Repeat after the minute boundary and the Pacific day boundary. Test a provider 5xx retry and malformed guide response to confirm each outbound call consumes another slot. Test a database outage and `AI_USAGE_PAUSED=true`: each must return safe 503 and invoke no provider call. Check direct `anon` and `authenticated` Data API attempts cannot read or change `ai_usage_windows` or invoke `reserve_ai_usage`.

Restore production values, run a complete sample-paper section, and inspect provider request counts, Vercel function logs, and both dashboards. Verify the visible error messages and retry behavior. The SQL concurrency, Data API, provider dashboard, spending-cap, and live UI checks are pending access to a non-production project and the Gemini/Vercel billing settings. Fixed windows allow a brief boundary burst of up to two adjacent windows; select thresholds with that headroom. Counters require periodic deletion of expired rows as routine database maintenance; none is scheduled by this ticket.

## Observed quota (2026-11-04)

AI Studio → Rate Limit for project **RRPT** (`gen-lang-client-0962769107`, the project behind the configured key) shows the **Free tier**. The billing account's prepay credits are depleted, and no paid tier is active. Over the last 28 days, the limits and peak usage were:

| Model | RPM (peak / limit) | TPM (peak / limit) | RPD (peak / limit) |
| --- | --- | --- | --- |
| Gemini 3.5 Flash Lite | 4 / 15 | 3.29K / 250K | 14 / 500 |
| Gemini 3.1 Flash Lite | 1 / 15 | 5 / 250K | 1 / 500 |

The project-level app limits must stay below the provider's 15 RPM and 500 RPD, with headroom for other clients of the project. The values set on 2026-11-04 (project 30/minute and 1000/day) exceed those limits. The proposed production values are account 6/minute and 100/day, and project 12/minute and 400/day; they need owner approval plus a redeploy. On the Free tier there are no charges, so no spend cap applies. If billing is enabled later, use prepay with auto-reload off, so the prepaid balance is the hard cap, and add a project spend cap. The Vercel project is on the Hobby plan: spend management and usage alerts are Pro features, and Hobby usage pauses at plan limits rather than billing overages. The owner reviews Vercel → Usage periodically.

## Production values applied and verified (2026-11-04)

With owner approval, the Vercel Production variables were changed to `AI_ACCOUNT_MINUTE_LIMIT=6`, `AI_ACCOUNT_DAY_LIMIT=100`, `AI_PROJECT_MINUTE_LIMIT=12`, `AI_PROJECT_DAY_LIMIT=400`, and `AI_USAGE_PAUSED=false` (Config type, Production only). The values were confirmed after a reload and applied by Production deployment `main` @ `90b1557`. On production, seven concurrent authenticated guide requests for seven uncached sections from one account returned 2×200, 4×429 `AI_USAGE_LIMIT_REACHED` (`Retry-After` 42–44 s), and 1×503 `GEMINI_UNAVAILABLE` (a provider failure after its reservations). `ai_usage_windows` then showed exactly 6 for that account's minute window and 6 for the project minute window, so the four rejected requests made no provider call. Guides may use two calls (a validation retry), so a burst can admit fewer than six requests. The owner confirmed the Free tier; no spend cap applies until billing is enabled. Vercel is on Hobby, which has no spend alerts; the owner reviews Vercel → Usage.

## Recommended values (T0030, 2026-11-06)

The recommended account daily limit is now **60** (`AI_ACCOUNT_DAY_LIMIT=60`). The other recommended values are unchanged: account 5/minute, project 450/day and 10/minute. Production ran account 40/day and 5/minute and project 450/day and 10/minute from 2026-11-05. A 12-section paper needs roughly 76–113 calls, so at 40/day learners hit the limit mid-paper.

The section outline estimates AI calls for the kept sections, approximately:

- Each kept section uses 6 to 9 calls: 1–2 for the lesson (a validation repair), 1–3 for checkpoint questions (provider-error retries), and 1 grading call for each of the 4 checkpoint answers.
- The final synthesis (T0032) adds an allowance of 4 to 5 calls: four graded prompts plus one rubric call.

The outline also shows the number of days at the account's configured daily limit, read from `GET /api/usage`. The code (`src/lib/ai-usage-estimate.ts`) never hard-codes the limit. Not counted: the optional lesson writing grade, regrading, reader questions, and lessons already saved.

**Owner action:** set `AI_ACCOUNT_DAY_LIMIT=60` in Vercel Production and redeploy. 60 per account is below the 450 project daily limit and the provider's 500 RPD, but eight accounts at their full allowance would exceed the project limit. The project limit still protects the shared quota.
