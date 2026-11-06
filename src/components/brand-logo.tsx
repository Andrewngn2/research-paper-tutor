import { BRAND_LOGO_ARTWORK, BRAND_NAME, type BrandLogoVariant } from "../lib/brand-logo";

interface BrandLogoProps {
  variant?: BrandLogoVariant;
  /** True when the logo sits inside a link or control that already has an accessible name. */
  decorative?: boolean;
  className?: string;
}

/** The HUGRPT logo, one colour throughout (`currentColor`), so it follows the surrounding text in every theme. */
export default function BrandLogo({ variant = "lockup", decorative = false, className }: BrandLogoProps) {
  const { width, height, path } = BRAND_LOGO_ARTWORK[variant];
  const classes = ["brand-logo", `brand-logo--${variant}`, className].filter(Boolean).join(" ");
  const a11y = decorative
    ? { "aria-hidden": true, focusable: false }
    : { role: "img", "aria-label": BRAND_NAME };
  return (
    <svg className={classes} viewBox={`0 0 ${width} ${height}`} xmlns="http://www.w3.org/2000/svg" {...a11y}>
      <path fill="currentColor" d={path} />
    </svg>
  );
}
