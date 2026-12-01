"use client";

import { lazy, Suspense, useMemo } from "react";
import { passageSegments } from "../lib/passage-math";

/** KaTeX and its stylesheet load only when a passage has math, in their own chunk. */
const PassageFormula = lazy(() => import("./passage-formula"));

/**
 * A stored paper passage with its math rendered (T0101): bare LaTeX and LaTeXML equation rows from arXiv HTML
 * imports, and delimited math. Prose stays plain React text. Until KaTeX loads, each formula shows as stored.
 */
export default function PassageText({ text }: { text: string }) {
  const segments = useMemo(() => passageSegments(text), [text]);
  return <>{segments.map((segment, index) => segment.kind === "text"
    ? segment.text
    : (
      <Suspense key={index} fallback={segment.source}>
        <PassageFormula latex={segment.latex} display={segment.display} label={segment.label} source={segment.source} />
      </Suspense>
    ))}</>;
}
