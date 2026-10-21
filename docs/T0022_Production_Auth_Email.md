# T0022 production signup and recovery email

This is the configuration and acceptance checklist for the existing Supabase Auth project and the restricted Vercel pilot at `https://research-paper-tutor.vercel.app`. It does not record that the account-side settings have been applied. Do not invite external users until the checks below pass with a fresh external mailbox.

**Observed 2026-10-21:** The existing Supabase project still uses default SMTP; its Emails page requires custom SMTP before templates can be edited. Its Site URL still points to `https://research-paper-tutor-andrew-does-stuff.vercel.app/`, and the exact new production callback URLs are absent. The release coordinator is handling URL configuration separately. No external delivery or domain-authentication result has been recorded.

## Configure the existing Supabase project

1. Confirm that the project's public URL matches the `NEXT_PUBLIC_SUPABASE_URL` used by the deployed Vercel app. In **Authentication → Providers → Email**, keep email/password signup enabled and require email confirmation for new pilot accounts. Record the project's actual settings in the T0022 verification record without copying credentials.
2. Choose an SMTP service that supports transactional mail. Verify a sending domain you control with the service, including its required DKIM and SPF DNS records; publish a DMARC policy for that domain and check that the provider reports authentication as passing. Set a recognizable sender name and an address at the verified domain. Disable the provider's link rewriting or click tracking for Auth messages. Add the SMTP host, port, username, and password only in **Supabase → Authentication → Emails → SMTP Settings**. Do not add SMTP credentials to Vercel, `.env.local`, Git, screenshots, or logs. Send a provider test message and inspect its authentication result.
3. In **Authentication → URL Configuration**, set **Site URL** to the exact production origin `https://research-paper-tutor.vercel.app` (no path). Allow the exact production callback `https://research-paper-tutor.vercel.app/auth/confirm` and the recovery callback `https://research-paper-tutor.vercel.app/auth/confirm?flow=recovery`. Keep only local callback origins that are actively used, with both exact paths and the actual port. For a Vercel Preview test, add only that deployment's two exact callback URLs, remove them afterward, and do not use a broad `*.vercel.app` wildcard. Confirm the setting in the dashboard after saving; the app supplies its current origin in `emailRedirectTo` and `redirectTo`.
4. Inspect **Authentication → Emails → Templates**. The **Confirm signup** link must send the token hash to the app's callback, using the allowlisted redirect supplied by the app: `<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Confirm your email</a>`. The app's server exchanges that hash and redirects to `/dashboard`. Keep the **Reset password** link on Supabase's `{{ .ConfirmationURL }}` flow, which carries the recovery redirect and PKCE code back to `/auth/confirm?flow=recovery`; the app then opens the new-password form. Do not use the confirmation template's `type=email` link for recovery. Save each template and inspect a delivered message's final destination host and path without sharing or logging its one-time URL. Keep subjects short and avoid user-provided data in templates.
5. In **Authentication → Rate Limits**, inspect the project email-send and per-address request limits, and compare them with the SMTP provider's hourly/daily limits and planned pilot invitation pace. Leave room for confirmation retries and password recovery. Record the actual values and who monitors rejected sends; do not infer them from documentation defaults. Suppress bulk signups or space invitations if the verified limit is insufficient. Review Supabase Auth email events and provider bounces/rejections during testing.

## Live acceptance sequence

Use a fresh external test mailbox and the protected production Vercel domain in one browser profile. Do not paste a password, full email link, token, code, or SMTP credential into the repository or verification record.

1. Sign up through `/login`. Confirm a message arrives, measure approximate delivery time, note inbox or spam placement and sender authentication, and inspect only the link's host and path. Open it once in the same browser profile. Confirm the callback reaches `/dashboard`, then sign out and sign in with the original password.
2. Request recovery from `/login?mode=reset` for that account. Open the delivered link once in the **same browser profile that requested it** so the PKCE verifier cookie is available. Confirm the new-password form opens, set a different password, sign out, and sign in with the new password. Check the mailbox's spam placement and Supabase/provider send events. If a mail client launches another browser, copy the link into the requesting browser profile without publishing or logging it.
3. Visit `/auth/confirm` with no token, then exercise an invalid or previously used link in a disposable test account. Confirm a safe failure message and no dashboard access. Use a fresh link for each retry; do not repeatedly consume the same one-time URL. Verify unknown-address recovery still gives the generic inbox message.
4. Repeat confirmation and recovery with a second mailbox provider if available. Record which providers were tested, delivery times, authentication pass/fail, and any bounces or rate-limit events. An untested provider stays an explicit limitation.

Completion requires observed external delivery and end-to-end sign-in after both flows, verified domain authentication and rate limits, and no credential or token disclosure. A source review, build, or successful mail request alone does not meet T0022 acceptance.

## Reference

- [Supabase: Send emails with custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Supabase: Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Supabase: Email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
- [Supabase: Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
