import type { MetadataRoute } from "next";
import { BRAND_NAME } from "./brand-logo.ts";

/** The canonical production address. www.hugrpt.com and hugrpt.vercel.app serve the same app; search engines should index this one. */
export const SITE_URL = "https://hugrpt.com";

export const SITE_TITLE = `${BRAND_NAME}: guided research paper reading for students`;

export const SITE_DESCRIPTION =
  "HUGRPT helps students read research papers: paste an arXiv link or PDF, follow a section-by-section guide, answer questions, and get rubric-based feedback.";

/** Public pages worth indexing. Signed-in pages, auth callbacks and APIs are left out on purpose. */
export const PUBLIC_PATHS = ["/", "/data-handling"] as const;

/** Paths crawlers should skip: private workspace pages, auth callbacks and API routes. */
export const PRIVATE_PATH_PREFIXES = ["/dashboard", "/api/", "/auth/"] as const;

export function absoluteUrl(path: string): string {
  return new URL(path, SITE_URL).toString();
}

export function buildRobots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: [...PRIVATE_PATH_PREFIXES] }],
    sitemap: absoluteUrl("/sitemap.xml"),
    host: SITE_URL,
  };
}

export function buildSitemap(lastModified: Date): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({
    url: absoluteUrl(path),
    lastModified,
    changeFrequency: "monthly",
    priority: path === "/" ? 1 : 0.5,
  }));
}

/** schema.org description of the site and app, embedded on the home page as JSON-LD for search and AI answer engines. */
export function buildStructuredData(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: absoluteUrl("/"),
        name: BRAND_NAME,
        description: SITE_DESCRIPTION,
        inLanguage: "en",
      },
      {
        "@type": "WebApplication",
        "@id": `${SITE_URL}/#app`,
        name: BRAND_NAME,
        url: absoluteUrl("/"),
        description: SITE_DESCRIPTION,
        applicationCategory: "EducationalApplication",
        operatingSystem: "Web browser",
        audience: { "@type": "EducationalAudience", educationalRole: "student" },
        featureList: [
          "Import a paper from an arXiv link or ID, or upload a PDF",
          "Section-by-section reading guides with goals, key ideas and terms",
          "Comprehension questions grounded in the paper's own text",
          "Rubric-based feedback on written answers",
          "Saved papers, drafts and results",
        ],
      },
    ],
  };
}
