import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";
import "./workspace.css";
import { THEME_BOOTSTRAP_SCRIPT } from "../lib/theme";
import { SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from "../lib/site";

/** Body and interface text: Geist, a calm neo-grotesk (OFL, bundled in public/fonts as woff2). */
const geist = localFont({
  src: "../../public/fonts/Geist-Variable.woff2",
  variable: "--font-sans",
  display: "swap",
  weight: "100 900",
});

// Newsreader, Plex Sans and Plex Mono are declared in src/app/fonts/ and imported only by the pages that set them,
// because Next.js preloads a font on every route that imports its declaration (T0116, F154). The guide and error pages
// use only Geist, so they preload only Geist.

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: "HUGRPT",
  openGraph: {
    type: "website",
    siteName: "HUGRPT",
    locale: "en_US",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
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
