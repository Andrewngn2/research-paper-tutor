import type { Metadata } from "next";
import localFont from "next/font/local";
import { Pixelify_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import { THEME_BOOTSTRAP_SCRIPT } from "../lib/theme";

/** Body and interface text: Geist, a calm neo-grotesk (OFL, bundled in public/fonts). */
const geist = localFont({
  src: "../../public/fonts/Geist-Variable.ttf",
  variable: "--font-sans",
  display: "swap",
  weight: "100 900",
});

/** Display face for large titles and the wordmark (OFL). Fetched at build time and self-hosted by Next.js. */
const pixel = Pixelify_Sans({
  subsets: ["latin"],
  variable: "--font-pixel",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Research Paper Tutor",
  description:
    "A place to read research papers with guidance, check your understanding, and learn from feedback.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${pixel.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
