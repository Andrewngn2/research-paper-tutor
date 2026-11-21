import type { Metadata, MetadataRoute } from "next";
import { BRAND_NAME } from "./brand-logo.ts";

/** The canonical production address. www.hugrpt.com and hugrpt.vercel.app serve the same app; search engines should index this one. */
export const SITE_URL = "https://hugrpt.com";

export const SITE_TITLE = `${BRAND_NAME}: guided research paper reading for students`;

export const SITE_DESCRIPTION =
  "HUGRPT helps students read research papers: paste an arXiv link or PDF, follow a section-by-section guide, answer questions, and get rubric-based feedback.";

/** A public, indexable article page: a guide or explainer that answers one question a student might search for. */
export interface ContentPage {
  path: `/${string}`;
  /** The page's main heading, worded the way people search for it. */
  headline: string;
  /** Meta description, kept to 155 characters so search results show it whole. */
  description: string;
  /** Short link text for footers and related-reading lists. */
  linkLabel: string;
  /** ISO date the page was first published. */
  published: string;
}

export const CONTENT_PAGES: readonly ContentPage[] = [
  {
    path: "/how-to-read-a-research-paper",
    headline: "How to read a research paper",
    description:
      "A step-by-step method for reading research papers: what to read first, how to handle jargon and math, and how to check that you understood it.",
    linkLabel: "How to read a research paper",
    published: "2026-11-20",
  },
  {
    path: "/how-to-understand-an-arxiv-paper",
    headline: "How to understand an arXiv paper",
    description:
      "What arXiv is, how to read an arXiv ID, which version and format to read, and how to find the background you need before you start.",
    linkLabel: "How to understand an arXiv paper",
    published: "2026-11-20",
  },
  {
    path: "/how-it-works",
    headline: "How HUGRPT works",
    description:
      "HUGRPT walks you through a research paper: bring it from arXiv or a PDF, read each section with a guide, answer questions, and get feedback.",
    linkLabel: "How HUGRPT works",
    published: "2026-11-20",
  },
];

/** Who can use the app today. One sentence, shared by every page that mentions access, so it changes in one place. */
export const ACCESS_NOTE = "HUGRPT is in a small invite-only beta right now.";

/** Public pages worth indexing. Signed-in pages, auth callbacks and APIs are left out on purpose. */
export const PUBLIC_PATHS: readonly string[] = ["/", ...CONTENT_PAGES.map((page) => page.path), "/data-handling"];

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

/** schema.org Article markup for one content page. */
export function buildArticleStructuredData(page: ContentPage): Record<string, unknown> {
  const publisher = { "@type": "Organization", name: BRAND_NAME, url: absoluteUrl("/") };
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: page.headline,
    description: page.description,
    url: absoluteUrl(page.path),
    mainEntityOfPage: absoluteUrl(page.path),
    datePublished: page.published,
    inLanguage: "en",
    author: publisher,
    publisher,
    isPartOf: { "@id": `${SITE_URL}/#website` },
  };
}

export function contentPage(path: ContentPage["path"]): ContentPage {
  const page = CONTENT_PAGES.find((candidate) => candidate.path === path);
  if (!page) throw new Error(`Unknown content page: ${path}`);
  return page;
}

/** The shared link-preview image, served by src/app/opengraph-image.tsx. */
const PREVIEW_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: SITE_TITLE };

/**
 * Page metadata for one content page. A page's own `openGraph` replaces the inherited one, so the preview image is
 * repeated here to keep link previews working.
 */
export function contentPageMetadata(page: ContentPage, titleSuffix: string): Metadata {
  return {
    title: `${page.headline}: ${titleSuffix} | ${BRAND_NAME}`,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      type: "article",
      siteName: BRAND_NAME,
      locale: "en_US",
      title: page.headline,
      description: page.description,
      url: page.path,
      publishedTime: page.published,
      images: [PREVIEW_IMAGE],
    },
    twitter: { card: "summary_large_image", title: page.headline, description: page.description, images: [PREVIEW_IMAGE] },
  };
}
