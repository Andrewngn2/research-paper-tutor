/**
 * T0080: invite-only beta access. A signed-in account may use the app only when its email is on `BETA_ALLOWED_EMAILS`.
 * On any Vercel production or preview deployment an unset or empty list blocks everyone (fail closed); locally, an unset
 * list allows every signed-in account so development keeps working.
 */

export type BetaAccessConfig = { allowlist: string | undefined; deployed: boolean };

type Env = Readonly<Record<string, string | undefined>>;

export function betaAccessConfig(env: Env = process.env): BetaAccessConfig {
  const vercelEnv = env.VERCEL_ENV;
  return { allowlist: env.BETA_ALLOWED_EMAILS, deployed: vercelEnv === "production" || vercelEnv === "preview" };
}

/** Lower-cased emails from a comma-separated list, or null when the list is unset or has no entries. */
export function parseBetaAllowlist(raw: string | undefined): ReadonlySet<string> | null {
  const emails = (raw ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return emails.length > 0 ? new Set(emails) : null;
}

export function isBetaAllowed(email: string | null | undefined, config: BetaAccessConfig): boolean {
  const allowlist = parseBetaAllowlist(config.allowlist);
  if (!allowlist) return !config.deployed;
  const normalized = email?.trim().toLowerCase();
  return normalized ? allowlist.has(normalized) : false;
}

export const BETA_BLOCKED_BODY = {
  code: "BETA_INVITE_REQUIRED",
  error: "HUGRPT is in an invite-only beta, and this account is not on the invite list.",
} as const;

/** The access decision every authenticated API route applies: the user ID, or a 403 for an account that isn't invited. */
export function resolveApiAccess(
  identity: { userId: string; email: string | null | undefined },
  config: BetaAccessConfig,
): { userId: string } | { status: 403; body: typeof BETA_BLOCKED_BODY } {
  return isBetaAllowed(identity.email, config) ? { userId: identity.userId } : { status: 403, body: BETA_BLOCKED_BODY };
}

/** The "Send feedback" destination from `BETA_FEEDBACK_URL`; only an absolute https URL is used, anything else hides the link. */
export function betaFeedbackUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
