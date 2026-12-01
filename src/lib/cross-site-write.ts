import { isSameOriginRequest } from "./claim-origin.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

export type WriteRequest = { method: string; url: string; headers: Pick<Headers, "get"> };

/**
 * True when a state-changing /api request came from another site (T0093). SameSite=Lax cookies already stop most
 * cross-site writes; this is the second layer. Browsers send Sec-Fetch-Site, so it decides when present; otherwise a
 * present Origin must match. Requests with neither header (server-to-server tools) are left to the route's own auth.
 * /api/internal/* is exempt: Vercel Cron and the signed ingestion hand-off are server-to-server.
 */
export function isCrossSiteWrite({ method, url, headers }: WriteRequest): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  const { pathname } = new URL(url);
  if (!pathname.startsWith("/api/") || pathname.startsWith("/api/internal/")) return false;
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite) return !ALLOWED_FETCH_SITES.has(fetchSite.toLowerCase());
  const origin = headers.get("origin");
  return origin !== null && !isSameOriginRequest(origin, url, headers.get("host"));
}
