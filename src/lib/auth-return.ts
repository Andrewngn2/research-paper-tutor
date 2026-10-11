/** Only the learning dashboard is a permitted post-login destination. */
export function safeDashboardReturnTo(value: string | undefined): "/dashboard" | null {
  return value === "/dashboard" ? value : null;
}
