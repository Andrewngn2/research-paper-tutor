import assert from "node:assert/strict";
import test from "node:test";
import { PUBLIC_PATHS, SITE_URL, absoluteUrl, buildRobots, buildSitemap, buildStructuredData } from "../src/lib/site.ts";

test("robots allows the public site, blocks private paths, and points to the sitemap", () => {
  const robots = buildRobots();
  const rules = Array.isArray(robots.rules) ? robots.rules : [robots.rules];
  assert.equal(rules.length, 1);
  assert.equal(rules[0].userAgent, "*");
  assert.equal(rules[0].allow, "/");
  assert.deepEqual(rules[0].disallow, ["/dashboard", "/api/", "/auth/"]);
  assert.equal(robots.sitemap, "https://hugrpt.com/sitemap.xml");
});

test("sitemap lists only public pages on the canonical domain", () => {
  const when = new Date("2026-11-19T00:00:00Z");
  const entries = buildSitemap(when);
  assert.deepEqual(entries.map((entry) => entry.url), ["https://hugrpt.com/", "https://hugrpt.com/data-handling"]);
  assert.equal(entries.length, PUBLIC_PATHS.length);
  for (const entry of entries) {
    assert.equal(entry.lastModified, when);
    assert.ok(!entry.url.includes("/dashboard"));
  }
});

test("absolute URLs use the canonical domain", () => {
  assert.equal(SITE_URL, "https://hugrpt.com");
  assert.equal(absoluteUrl("/data-handling"), "https://hugrpt.com/data-handling");
});

test("structured data describes the site and the web app", () => {
  const data = buildStructuredData();
  assert.equal(data["@context"], "https://schema.org");
  const graph = data["@graph"];
  assert.ok(Array.isArray(graph));
  assert.deepEqual(graph.map((node: { "@type": string }) => node["@type"]), ["WebSite", "WebApplication"]);
  assert.ok(!JSON.stringify(data).includes("<"));
});
