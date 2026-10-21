/** Require a browser claim request to come from this application's origin. */
export function isSameOriginClaim(origin: string | null, requestUrl: string, host: string | null): boolean {
  if (origin === null) return false;
  const url = new URL(requestUrl);
  return origin === `${url.protocol}//${host ?? url.host}`;
}
