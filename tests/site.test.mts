import assert from "node:assert/strict";
import test from "node:test";
import {
  CONTENT_PAGES,
  PUBLIC_PATHS,
  SITE_URL,
  absoluteUrl,
  buildArticleStructuredData,
  buildRobots,
  buildSitemap,
  buildStructuredData,
  contentPage,
  contentPageMetadata,
} from "../src/lib/site.ts";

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
  assert.deepEqual(entries.map((entry) => entry.url), [
    "https://hugrpt.com/",
    "https://hugrpt.com/how-to-read-a-research-paper",
    "https://hugrpt.com/how-to-understand-an-arxiv-paper",
    "https://hugrpt.com/how-it-works",
    "https://hugrpt.com/data-handling",
  ]);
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

test("content pages have unique paths and descriptions short enough for search results", () => {
  const paths = CONTENT_PAGES.map((page) => page.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const page of CONTENT_PAGES) {
    assert.ok(page.description.length <= 155, `${page.path} description is ${page.description.length} characters`);
    assert.ok(!page.path.startsWith("/dashboard") && !page.path.startsWith("/api/"));
    assert.match(page.published, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("article structured data points at the canonical page", () => {
  const page = contentPage("/how-it-works");
  const data = buildArticleStructuredData(page);
  assert.equal(data["@type"], "Article");
  assert.equal(data.url, "https://hugrpt.com/how-it-works");
  assert.equal(data.headline, "How HUGRPT works");
  assert.ok(!JSON.stringify(data).includes("<"));
});

test("looking up an unknown content page fails loudly", () => {
  assert.throws(() => contentPage("/not-a-page"), /Unknown content page/);
});

test("content page metadata keeps the canonical URL and the preview image", () => {
  const metadata = contentPageMetadata(contentPage("/how-to-read-a-research-paper"), "a step-by-step guide");
  assert.equal(metadata.title, "How to read a research paper: a step-by-step guide | HUGRPT");
  assert.deepEqual(metadata.alternates, { canonical: "/how-to-read-a-research-paper" });
  const images = metadata.openGraph?.images;
  assert.ok(Array.isArray(images) && images.length === 1);
});
