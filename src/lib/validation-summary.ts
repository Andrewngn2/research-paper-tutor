import { ZodError } from "zod";

/** At most this many schema issues go into one log line. */
const MAX_ISSUES = 5;

/**
 * Why a model result failed validation, for the server log (T0103, F161): schema paths and rule messages only.
 * Zod's messages name the rule ("Too small: expected array to have >=2 items"), never the input, and the app's own
 * errors carry fixed messages, so no paper text or model output reaches the log.
 */
export function validationSummary(error: unknown): string {
  const detail = error instanceof Error && "detail" in error ? (error as { detail: unknown }).detail : error;
  if (detail instanceof ZodError) {
    return detail.issues.slice(0, MAX_ISSUES).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
  }
  if (detail instanceof Error) return detail.message.slice(0, 200);
  if (typeof detail === "string" && detail !== error) return detail.slice(0, 200);
  return "unknown error";
}
