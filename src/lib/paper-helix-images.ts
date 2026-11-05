/**
 * Figures and pages from the repository's standard sample paper (fixtures/papers/README.md), reused under its
 * CC BY 4.0 license with the attribution below. Rendered from the fixture PDF with macOS PDFKit.
 */
export const PAPER_HELIX_ATTRIBUTION = {
  title: "The citation advantage of linking publications to research data",
  authors: "Colavizza, Hrynaszkiewicz, Staden, Whitaker & McGillivray",
  venue: "PLOS ONE, 2020",
  url: "https://doi.org/10.1371/journal.pone.0230416",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
} as const;

export type PaperHelixImage = { src: string; aspect: number; height: number };

const DIR = "/papers/colavizza-2020";
const figure = (name: string, width: number, height: number): PaperHelixImage => ({ src: `${DIR}/${name}.jpg`, aspect: width / height, height: 1.55 });
const page = (number: string): PaperHelixImage => ({ src: `${DIR}/page-${number}.jpg`, aspect: 560 / 724, height: 2.35 });

/** Interleaved so colorful figures alternate with full pages as the helix turns. */
export const PAPER_HELIX_IMAGES: PaperHelixImage[] = [
  figure("fig2-b", 640, 350),
  page("01"),
  figure("fig2-a", 640, 356),
  figure("fig1", 760, 373),
  page("06"),
  figure("fig2-e", 520, 344),
  figure("fig2-g", 520, 286),
  page("03"),
  figure("fig2-c", 520, 358),
  figure("fig2-h", 520, 285),
  page("09"),
  figure("fig2-d", 520, 346),
  figure("fig2-f", 520, 296),
  page("10"),
];
