import { Geist_Mono } from "next/font/google";

/**
 * Keyboard hints and LaTeX source in the workspace, the only text set in monospace (T0134). Geist's own mono, so it
 * matches the interface face. Not preloaded: it sets a few small labels, never the first text a page shows.
 */
export const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap", weight: ["400", "500"], preload: false });
