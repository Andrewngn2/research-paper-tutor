import assert from "node:assert/strict";
import test from "node:test";
import nextConfig, { SECURITY_HEADERS } from "../next.config.ts";
import { isCrossSiteWrite } from "../src/lib/cross-site-write.ts";
import { isArxivId } from "../src/lib/arxiv-url.ts";
import { ResearchPaperMetadataSchema } from "../src/lib/research-paper.ts";

const ORIGIN = "http://localhost:3000";
function request(method: string, path: string, headers: Record<string, string> = {}) {
  const all = new Headers({ host: "localhost:3000", ...headers });
  return { method, url: `${ORIGIN}${path}`, headers: all };
}

test("every route sends the security headers", async () => {
  const rules = await nextConfig.headers?.();
  assert.ok(rules);
  const all = rules.find((rule) => rule.source === "/:path*");
  assert.deepEqual(all?.headers, SECURITY_HEADERS);
  const byKey = new Map(SECURITY_HEADERS.map(({ key, value }) => [key, value]));
  assert.match(byKey.get("Content-Security-Policy") ?? "", /frame-ancestors 'none'/);
  assert.match(byKey.get("Content-Security-Policy") ?? "", /object-src 'none'/);
  assert.equal(byKey.get("X-Frame-Options"), "DENY");
  assert.equal(byKey.get("X-Content-Type-Options"), "nosniff");
  assert.equal(byKey.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.doesNotMatch(byKey.get("Permissions-Policy") ?? "", /clipboard/, "copying a summary still works");
});

test("a cross-site API write is refused", () => {
  assert.equal(isCrossSiteWrite(request("POST", "/api/grade", { "sec-fetch-site": "cross-site" })), true);
  assert.equal(isCrossSiteWrite(request("DELETE", "/api/papers/x", { "sec-fetch-site": "same-site" })), true, "a sibling subdomain is not trusted");
  assert.equal(isCrossSiteWrite(request("POST", "/api/grade", { origin: "https://evil.example" })), true, "Origin decides without Sec-Fetch-Site");
});

test("the app's own writes and reads pass", () => {
  assert.equal(isCrossSiteWrite(request("POST", "/api/grade", { "sec-fetch-site": "same-origin", origin: ORIGIN })), false);
  assert.equal(isCrossSiteWrite(request("POST", "/api/grade", { "sec-fetch-site": "none" })), false, "typed or bookmarked");
  assert.equal(isCrossSiteWrite(request("POST", "/api/grade", { origin: ORIGIN })), false);
  assert.equal(isCrossSiteWrite(request("POST", "/api/grade")), false, "no browser headers: left to the route's auth");
  assert.equal(isCrossSiteWrite(request("GET", "/api/usage", { "sec-fetch-site": "cross-site" })), false, "reads are not writes");
});

test("every API route is checked; non-API routes are exempt", () => {
  assert.equal(isCrossSiteWrite(request("POST", "/api/internal/anything", { "sec-fetch-site": "cross-site" })), true);
  assert.equal(isCrossSiteWrite(request("POST", "/api/research/papers", { "sec-fetch-site": "cross-site" })), true);
  assert.equal(isCrossSiteWrite(request("POST", "/dashboard", { "sec-fetch-site": "cross-site" })), false);
});

const metadata = { title: "T", authors: [], abstract: "", categories: [], urls: [], extractionMethod: "arxiv_html", fullTextAvailable: true, warnings: [] } as const;

test("arXiv ids are checked before they become arxiv.org paths", () => {
  for (const id of ["2401.12345", "1706.03762", "2401.12345v2", "hep-th/9901001", "math.GT/0309136"]) assert.equal(isArxivId(id), true, id);
  for (const id of ["../../login", "2401.12345/../x", "abs/2401.12345", "", "2401.123"]) assert.equal(isArxivId(id), false, id);
  assert.equal(ResearchPaperMetadataSchema.parse({ ...metadata, arxivId: "2401.12345", version: "v2" }).arxivId, "2401.12345");
});

test("saved metadata with a bad arXiv id still loads, without the id", () => {
  const parsed = ResearchPaperMetadataSchema.parse({ ...metadata, arxivId: "../../login" });
  assert.equal(parsed.arxivId, undefined);
  assert.equal(parsed.title, "T");
});

test("only loopback hosts reach the app's data, against DNS rebinding (T0140)", async () => {
  const { hostnameOf, isAllowedHost } = await import("../src/lib/local-host.ts");
  for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST", "app.localhost:3000"]) assert.equal(isAllowedHost(host, {}), true, host);
  for (const host of ["evil.example:3000", "localhost.evil.example", "127.0.0.1.nip.io", "192.168.1.20:3000", "", null]) assert.equal(isAllowedHost(host, {}), false, String(host));
  assert.equal(isAllowedHost("hugrpt.lan:3000", { HUGRPT_ALLOWED_HOSTS: "hugrpt.lan, other.lan" }), true);
  assert.equal(hostnameOf("[::1]:3000"), "[::1]");
});

test("every route acts as the one local user; there is no sign-in (T0140)", async () => {
  const { requireApiUser, requireVerifiedApiUser, requireApiAuth } = await import("../src/lib/required-auth.ts");
  const { LOCAL_USER_ID } = await import("../src/lib/local-user.ts");
  assert.deepEqual(await requireApiUser(), { userId: LOCAL_USER_ID });
  assert.deepEqual(await requireVerifiedApiUser(), { userId: LOCAL_USER_ID });
  assert.equal(await requireApiAuth(), null);
});
