import type { Metadata } from "next";
import localFont from "next/font/local";
import { IBM_Plex_Mono, IBM_Plex_Sans, Newsreader } from "next/font/google";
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

/** Workspace faces: Newsreader (a serif drawn for long reading) sets titles, Plex Sans the interface, and Plex Mono
 * keyboard hints and counts. All OFL, fetched at build time and self-hosted by Next.js. The landing page keeps Geist.
 * Every page preloads the fonts in this file, so it holds only what public pages use: the landing page sets upright
 * Newsreader and Plex Mono, and /login upright Newsreader and Plex Sans. Plex Sans is not preloaded, because outside the
 * workspace only /login uses it; a second, preloaded declaration in the dashboard would download its files twice under
 * two URLs. dashboard/layout.tsx adds Newsreader italic, which only the workspace sets. */
const serif = Newsreader({ subsets: ["latin"], variable: "--font-serif", display: "swap" });
const ui = IBM_Plex_Sans({ subsets: ["latin"], variable: "--font-ui", display: "swap", weight: ["400", "500", "600"], preload: false });
const mono = IBM_Plex_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap", weight: ["400", "500"] });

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
    <html lang="en" className={`${geist.variable} ${serif.variable} ${ui.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
