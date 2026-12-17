import { isSameOriginRequest } from "./claim-origin.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

export type WriteRequest = { method: string; url: string; headers: Pick<Headers, "get"> };

/**
 * True when a state-changing /api request came from another site (T0093). A local install has no sign-in (T0140), so
 * this is what stops a web page in the same browser from writing to the app. Browsers send Sec-Fetch-Site, so it
 * decides when present; otherwise a present Origin must match. Requests with neither header come from tools such as
 * curl, not from a web page. No /api route is exempt (T0141 removed the server-to-server /api/internal routes).
 */
export function isCrossSiteWrite({ method, url, headers }: WriteRequest): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  const { pathname } = new URL(url);
  if (!pathname.startsWith("/api/")) return false;
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite) return !ALLOWED_FETCH_SITES.has(fetchSite.toLowerCase());
  const origin = headers.get("origin");
  return origin !== null && !isSameOriginRequest(origin, url, headers.get("host"));
}
