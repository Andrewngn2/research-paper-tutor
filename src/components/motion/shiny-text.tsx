import type { ReactNode } from "react";
import styles from "./motion.module.css";

/**
 * Text with a slow highlight passing across it, for work in progress ("Reading the section…").
 * Adapted from React Bits "ShinyText" (reactbits.dev, MIT + Commons Clause) as a CSS-only sweep.
 * With reduced motion it is plain text.
 */
export default function ShinyText({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={`${styles.shiny}${className ? ` ${className}` : ""}`}>{children}</span>;
}
