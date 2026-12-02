import { IBM_Plex_Sans } from "next/font/google";

/**
 * The workspace and /login interface face, declared once so the two never download it twice. Not preloaded: the
 * production build puts the landing page's and /login's font CSS in one shared chunk, so preloading it for /login
 * would also preload it on the landing page, which never sets it (T0116, F154).
 */
export const plexSans = IBM_Plex_Sans({ subsets: ["latin"], variable: "--font-ui", display: "swap", weight: ["400", "500", "600"], preload: false });
