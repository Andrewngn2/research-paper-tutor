/**
 * DNS-rebinding protection for a server with no sign-in (T0140). A web page can point its own domain at 127.0.0.1;
 * the browser then treats requests to this app as same-origin with that page. Such requests still name the page's
 * domain in `Host`, so only loopback names are accepted (plus any hosts listed in `HUGRPT_ALLOWED_HOSTS`,
 * comma-separated, for people who deliberately serve the app under another name).
 */
const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The hostname of a `Host` header, lowercased, without the port (IPv6 literals keep their brackets). */
export function hostnameOf(host: string): string {
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0];
}

export function isAllowedHost(host: string | null, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (!host) return false;
  const name = hostnameOf(host);
  if (LOOPBACK_NAMES.has(name) || name.endsWith(".localhost")) return true;
  const extra = (env["HUGRPT_ALLOWED_HOSTS"] ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return extra.includes(name);
}
