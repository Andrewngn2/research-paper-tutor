const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

export function authCallbackOrigin(requestUrl: string, incomingHost: string | null): URL {
  const origin = new URL(requestUrl);
  // Next's local production server can normalize request.url to localhost.
  // Keep the host that received the cookie when both names are local.
  if (LOCAL_HOST.test(origin.host) && incomingHost && LOCAL_HOST.test(incomingHost)) {
    origin.host = incomingHost;
  }
  return origin;
}

export function authCallbackPaths(flow: string | null): { destination: string; failure: string } {
  return flow === "recovery"
    ? { destination: "/login?mode=reset&ready=1", failure: "/login?mode=reset&error=link" }
    : { destination: "/dashboard", failure: "/login?confirmation=failed" };
}
