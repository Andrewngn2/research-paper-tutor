import { Newsreader } from "next/font/google";

/** Upright Newsreader, for the landing page and /login. Next.js preloads a font on the routes that import its module (T0116, F154). */
export const newsreader = Newsreader({ subsets: ["latin"], variable: "--font-serif", display: "swap" });
