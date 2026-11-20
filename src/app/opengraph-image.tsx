import { ImageResponse } from "next/og";
import { BRAND_LOGO_ARTWORK } from "../lib/brand-logo";

export const alt = "HUGRPT: guided research paper reading for students";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const NAVY = "#1B1E3C";
const CREAM = "#F7F4EC";

/** The link preview shown when hugrpt.com is shared, built from the approved lockup artwork. */
export default function OpengraphImage(): ImageResponse {
  const { width, height, path } = BRAND_LOGO_ARTWORK.lockup;
  const logoWidth = 640;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 56,
          background: CREAM,
          color: NAVY,
        }}
      >
        <svg width={logoWidth} height={(logoWidth * height) / width} viewBox={`0 0 ${width} ${height}`}>
          <path fill={NAVY} d={path} />
        </svg>
        <div style={{ fontSize: 44, textAlign: "center", maxWidth: 960, lineHeight: 1.3 }}>
          Read research papers section by section, with questions and feedback.
        </div>
      </div>
    ),
    size,
  );
}
