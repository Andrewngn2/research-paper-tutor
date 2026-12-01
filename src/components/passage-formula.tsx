"use client";

import "katex/dist/katex.min.css";
import { useMemo } from "react";
import { renderLatex } from "../lib/math-render";
import styles from "./passage-text.module.css";

type Props = { latex: string; display: boolean; label: string | null; source: string };

/**
 * One formula from a stored passage (T0101), rendered by the research workspace's KaTeX setup (T0059: `trust:
 * false`, bounded size, MathML for screen readers). KaTeX's escaped output is the only HTML injected. `data-source`
 * keeps the stored text so a selection copies what the passage really says. A formula KaTeX can't parse is shown
 * exactly as stored.
 */
export default function PassageFormula({ latex, display, label, source }: Props) {
  const rendered = useMemo(() => renderLatex(latex, display), [latex, display]);
  if (!rendered.ok) return <>{source}</>;
  if (!display) return <span className={styles.inline} data-source={source} dangerouslySetInnerHTML={{ __html: rendered.html }} />;
  return (
    <span className={styles.display} data-source={source}>
      <span className={styles.formula} dangerouslySetInnerHTML={{ __html: rendered.html }} />
      {label && <span className={styles.label}>{label}</span>}
    </span>
  );
}
