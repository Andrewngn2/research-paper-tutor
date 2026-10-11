type AuthAction = "login" | "signup" | "signout";

export function validateAuthInput(email: string, password: string): string | null {
  if (!email.trim() || !password) return "Enter your email and password.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
  return null;
}

export function authErrorMessage(action: AuthAction, error: { code?: string } | null): string {
  if (action === "signout") return "We could not sign you out. Try again.";
  if (error?.code === "email_not_confirmed") return "Confirm your email using the link we sent, then log in.";
  if (error?.code === "invalid_credentials") return "The email or password was incorrect. Try again.";
  if (error?.code === "weak_password") return "Choose a stronger password and try again.";
  if (error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return "Too many attempts. Wait a little and try again.";
  }
  if (action === "signup") return "We could not create the account right now. Try again later.";
  return "We could not log you in right now. Try again later.";
}

export const AUTH_CONFIG_MESSAGE = "Account access is temporarily unavailable. Ask the site owner to check its configuration.";
