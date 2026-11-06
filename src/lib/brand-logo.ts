/**
 * HUGRPT "First Step" logo artwork. Each `path` is copied verbatim from the approved files in
 * output/brand/hugr/final-c (hugr-mark.svg, hugr-wordmark.svg, hugr-lockup.svg). The artwork is pixel art on a grid:
 * do not retrace, re-space or substitute a font. Some cells are 1.02 tall on purpose so neighbouring rows overlap
 * slightly and no hairline seam shows between them when the browser antialiases.
 */
export type BrandLogoVariant = "lockup" | "mark" | "wordmark";

export interface BrandLogoArtwork {
  /** viewBox width in grid units. */
  width: number;
  /** viewBox height in grid units. */
  height: number;
  path: string;
}

export const BRAND_NAME = "HUGRPT";

export const BRAND_LOGO_ARTWORK: Readonly<Record<BrandLogoVariant, BrandLogoArtwork>> = {
  mark: {
    width: 12,
    height: 8,
    path: "M3 0h2v1.02h-2zM7 0h2v1.02h-2zM3 1h2v1.02h-2zM7 1h2v1.02h-2zM3 2h2v1h-2zM7 2h2v1h-2zM0 3h2v1.02h-2zM10 3h2v1.02h-2zM0 4h2v1h-2zM10 4h2v1h-2zM1 5h2v1h-2zM9 5h2v1h-2zM2 6h8v1h-8zM4 7h4v1h-4z",
  },
  wordmark: {
    width: 54,
    height: 13,
    path: "M10 0h2v1.02h-2zM14 0h2v1.02h-2zM10 1h2v1.02h-2zM14 1h2v1.02h-2zM10 2h2v1h-2zM14 2h2v1h-2zM0 4h2v1.02h-2zM5 4h2v1.02h-2zM9 4h2v1.02h-2zM15 4h2v1.02h-2zM20 4h5v1.02h-5zM28 4h6v1.02h-6zM37 4h6v1.02h-6zM46 4h8v1.02h-8zM0 5h2v1.02h-2zM5 5h2v1.02h-2zM9 5h2v1.02h-2zM15 5h2v1.02h-2zM19 5h7v1h-7zM28 5h7v1h-7zM37 5h7v1h-7zM46 5h8v1h-8zM0 6h2v1.02h-2zM5 6h2v1.02h-2zM9 6h2v1.02h-2zM15 6h2v1.02h-2zM19 6h2v1.02h-2zM28 6h2v1.02h-2zM33 6h2v1.02h-2zM37 6h2v1.02h-2zM42 6h2v1.02h-2zM49 6h2v1.02h-2zM0 7h2v1.02h-2zM5 7h2v1.02h-2zM9 7h2v1.02h-2zM15 7h2v1.02h-2zM19 7h2v1.02h-2zM28 7h2v1.02h-2zM33 7h2v1.02h-2zM37 7h2v1.02h-2zM42 7h2v1.02h-2zM49 7h2v1.02h-2zM0 8h7v1.02h-7zM9 8h2v1.02h-2zM15 8h2v1.02h-2zM19 8h2v1.02h-2zM23 8h3v1.02h-3zM28 8h7v1h-7zM37 8h7v1h-7zM49 8h2v1.02h-2zM0 9h7v1h-7zM9 9h2v1.02h-2zM15 9h2v1.02h-2zM19 9h2v1.02h-2zM23 9h3v1h-3zM28 9h6v1h-6zM37 9h6v1h-6zM49 9h2v1.02h-2zM0 10h2v1.02h-2zM5 10h2v1.02h-2zM9 10h3v1h-3zM14 10h3v1h-3zM19 10h2v1.02h-2zM24 10h2v1.02h-2zM28 10h2v1.02h-2zM32 10h2v1h-2zM37 10h2v1.02h-2zM49 10h2v1.02h-2zM0 11h2v1.02h-2zM5 11h2v1.02h-2zM10 11h6v1h-6zM19 11h7v1h-7zM28 11h2v1.02h-2zM33 11h2v1.02h-2zM37 11h2v1.02h-2zM49 11h2v1.02h-2zM0 12h2v1h-2zM5 12h2v1h-2zM11 12h4v1h-4zM20 12h5v1h-5zM28 12h2v1h-2zM33 12h2v1h-2zM37 12h2v1h-2zM49 12h2v1h-2z",
  },
  lockup: {
    width: 45.6,
    height: 8,
    path: "M3 0h2v1.02h-2zM7 0h2v1.02h-2zM3 1h2v1.02h-2zM7 1h2v1.02h-2zM3 2h2v1h-2zM7 2h2v1h-2zM0 3h2v1.02h-2zM10 3h2v1.02h-2zM0 4h2v1h-2zM10 4h2v1h-2zM1 5h2v1h-2zM9 5h2v1h-2zM2 6h8v1h-8zM4 7h4v1h-4zM19.2 0.1h1.2v0.612h-1.2zM21.6 0.1h1.2v0.612h-1.2zM19.2 0.7h1.2v0.612h-1.2zM21.6 0.7h1.2v0.612h-1.2zM19.2 1.3h1.2v0.6h-1.2zM21.6 1.3h1.2v0.6h-1.2zM13.2 2.5h1.2v0.612h-1.2zM16.2 2.5h1.2v0.612h-1.2zM18.6 2.5h1.2v0.612h-1.2zM22.2 2.5h1.2v0.612h-1.2zM25.2 2.5h3v0.612h-3zM30 2.5h3.6v0.612h-3.6zM35.4 2.5h3.6v0.612h-3.6zM40.8 2.5h4.8v0.612h-4.8zM13.2 3.1h1.2v0.612h-1.2zM16.2 3.1h1.2v0.612h-1.2zM18.6 3.1h1.2v0.612h-1.2zM22.2 3.1h1.2v0.612h-1.2zM24.6 3.1h4.2v0.6h-4.2zM30 3.1h4.2v0.6h-4.2zM35.4 3.1h4.2v0.6h-4.2zM40.8 3.1h4.8v0.6h-4.8zM13.2 3.7h1.2v0.612h-1.2zM16.2 3.7h1.2v0.612h-1.2zM18.6 3.7h1.2v0.612h-1.2zM22.2 3.7h1.2v0.612h-1.2zM24.6 3.7h1.2v0.612h-1.2zM30 3.7h1.2v0.612h-1.2zM33 3.7h1.2v0.612h-1.2zM35.4 3.7h1.2v0.612h-1.2zM38.4 3.7h1.2v0.612h-1.2zM42.6 3.7h1.2v0.612h-1.2zM13.2 4.3h1.2v0.612h-1.2zM16.2 4.3h1.2v0.612h-1.2zM18.6 4.3h1.2v0.612h-1.2zM22.2 4.3h1.2v0.612h-1.2zM24.6 4.3h1.2v0.612h-1.2zM30 4.3h1.2v0.612h-1.2zM33 4.3h1.2v0.612h-1.2zM35.4 4.3h1.2v0.612h-1.2zM38.4 4.3h1.2v0.612h-1.2zM42.6 4.3h1.2v0.612h-1.2zM13.2 4.9h4.2v0.612h-4.2zM18.6 4.9h1.2v0.612h-1.2zM22.2 4.9h1.2v0.612h-1.2zM24.6 4.9h1.2v0.612h-1.2zM27 4.9h1.8v0.612h-1.8zM30 4.9h4.2v0.6h-4.2zM35.4 4.9h4.2v0.6h-4.2zM42.6 4.9h1.2v0.612h-1.2zM13.2 5.5h4.2v0.6h-4.2zM18.6 5.5h1.2v0.612h-1.2zM22.2 5.5h1.2v0.612h-1.2zM24.6 5.5h1.2v0.612h-1.2zM27 5.5h1.8v0.6h-1.8zM30 5.5h3.6v0.6h-3.6zM35.4 5.5h3.6v0.6h-3.6zM42.6 5.5h1.2v0.612h-1.2zM13.2 6.1h1.2v0.612h-1.2zM16.2 6.1h1.2v0.612h-1.2zM18.6 6.1h1.8v0.6h-1.8zM21.6 6.1h1.8v0.6h-1.8zM24.6 6.1h1.2v0.612h-1.2zM27.6 6.1h1.2v0.612h-1.2zM30 6.1h1.2v0.612h-1.2zM32.4 6.1h1.2v0.6h-1.2zM35.4 6.1h1.2v0.612h-1.2zM42.6 6.1h1.2v0.612h-1.2zM13.2 6.7h1.2v0.612h-1.2zM16.2 6.7h1.2v0.612h-1.2zM19.2 6.7h3.6v0.6h-3.6zM24.6 6.7h4.2v0.6h-4.2zM30 6.7h1.2v0.612h-1.2zM33 6.7h1.2v0.612h-1.2zM35.4 6.7h1.2v0.612h-1.2zM42.6 6.7h1.2v0.612h-1.2zM13.2 7.3h1.2v0.6h-1.2zM16.2 7.3h1.2v0.6h-1.2zM19.8 7.3h2.4v0.6h-2.4zM25.2 7.3h3v0.6h-3zM30 7.3h1.2v0.6h-1.2zM33 7.3h1.2v0.6h-1.2zM35.4 7.3h1.2v0.6h-1.2zM42.6 7.3h1.2v0.6h-1.2z",
  },
};
