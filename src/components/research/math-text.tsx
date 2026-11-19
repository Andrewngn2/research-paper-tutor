"use client";

import "katex/dist/katex.min.css";
import { useMemo } from "react";
import { renderLatex, segmentMath } from "../../lib/math-render";
import styles from "./research-workspace.module.css";

function MathSource({ source, display }: { source: string; display: boolean }) {
  return <code className={styles.mathSource} data-display={display || undefined}>{source}</code>;
}

/**
 * One formula. KaTeX's output is the only HTML injected (T0059; plan §11): it escapes the source, and with
 * `trust: false` it emits no links, images, ids or classes from the input. KaTeX's MathML carries the source for
 * screen readers; the title shows it on hover. A failed render, or `showSource`, shows the source as code.
 */
function Formula({ latex, display, source, showSource }: { latex: string; display: boolean; source: string; showSource: boolean }) {
  const rendered = useMemo(() => renderLatex(latex, display), [latex, display]);
  if (showSource || !rendered.ok) return <MathSource source={source} display={display} />;
  return <span className={styles.math} data-display={display || undefined} title={source} dangerouslySetInnerHTML={{ __html: rendered.html }} />;
}

/** Model text with its delimited math rendered; all other text stays plain React text. */
export default function MathText({ text, showSource = false }: { text: string; showSource?: boolean }) {
  const segments = useMemo(() => segmentMath(text), [text]);
  return <>{segments.map((segment, index) => segment.kind === "text"
    ? segment.text
    : <Formula key={index} latex={segment.latex} display={segment.display} source={segment.source} showSource={showSource} />)}</>;
}
