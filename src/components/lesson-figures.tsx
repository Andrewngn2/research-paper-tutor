"use client";

import { useId, useState } from "react";
import { figureImageAlt, versionedIdFromSrc, type LessonFigure } from "../lib/beginner-lesson";
import styles from "./lesson-figures.module.css";

function NewTabNote() {
  return <span className={styles.visuallyHidden}> (opens in a new tab)</span>;
}

function Figure({ figure, versionedId, failed, onFail }: { figure: LessonFigure; versionedId: string | null; failed: ReadonlySet<string>; onFail: (src: string) => void }) {
  return <div className={styles.item}>
    <figure className={styles.figure}>
      <div className={styles.panels}>
        {figure.images.map((image, index) => failed.has(image.src)
          ? <p key={`${index}:${image.src}`} className={styles.failed}>Image could not load from arXiv. <a href={image.src} target="_blank" rel="noopener noreferrer">Open it on arXiv<NewTabNote /></a></p>
          : <a key={`${index}:${image.src}`} className={styles.frame} href={image.src} target="_blank" rel="noopener noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element -- remote arXiv figure, hotlinked at its own size; next/image has no remote config here */}
            <img src={image.src} width={image.width ?? undefined} height={image.height ?? undefined} loading="lazy" decoding="async" referrerPolicy="no-referrer"
              alt={figureImageAlt(figure, index, figure.images.length)} onError={() => onFail(image.src)} />
            <NewTabNote />
          </a>)}
      </div>
      <figcaption className={styles.caption}>
        <span><strong>{figure.label}</strong>{figure.caption && <> {figure.caption}</>}</span>
        {versionedId && <span className={styles.credit}>From arXiv:{versionedId}</span>}
      </figcaption>
    </figure>
    {figure.explanation && <div className={styles.explanation}>
      <p>{figure.explanation}</p>
      {figure.lookFor && <p><strong>Look for:</strong> {figure.lookFor}</p>}
      {figure.sourceEvidence && <details><summary>Where the paper says this</summary><blockquote>{figure.sourceEvidence}</blockquote></details>}
    </div>}
  </div>;
}

/** The section's figures in the Paper step: hotlinked arXiv images, their captions and grounded notes. */
export default function LessonFigures({ figures }: { figures: readonly LessonFigure[] }) {
  const headingId = useId();
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  if (figures.length === 0) return null;
  const versionedId = versionedIdFromSrc(figures[0].images[0].src);
  const onFail = (src: string) => setFailed((current) => current.has(src) ? current : new Set(current).add(src));
  return <section className={styles.figures} aria-labelledby={headingId}>
    <h3 id={headingId}>Figures in this section</h3>
    {figures.map((figure) => <Figure key={figure.figureId} figure={figure} versionedId={versionedId} failed={failed} onFail={onFail} />)}
  </section>;
}
