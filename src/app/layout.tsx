import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";
import "./workspace.css";
import { THEME_BOOTSTRAP_SCRIPT } from "../lib/theme";
import { SITE_DESCRIPTION, SITE_TITLE } from "../lib/site";

/** Body and interface text: Geist, a calm neo-grotesk (OFL, bundled in public/fonts as woff2). */
const geist = localFont({
  src: "../../public/fonts/Geist-Variable.woff2",
  variable: "--font-sans",
  display: "swap",
  weight: "100 900",
});

// Newsreader and Geist Mono are declared in src/app/fonts/ and imported only by the pages that set them,
// because Next.js preloads a font on every route that imports its declaration (T0116, F154). The data and error pages
// use only Geist, so they preload only Geist.

/** A local app: nothing is published, so there is no canonical URL, link preview or search indexing (T0143). */
export const metadata: Metadata = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: "HUGRPT",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={geist.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
