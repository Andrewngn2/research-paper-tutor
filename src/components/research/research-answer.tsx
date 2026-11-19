"use client";

import { useState } from "react";
import { hasMath } from "../../lib/math-render";
import { chipLabel, chipText, type AnswerView, type CitationChip } from "./answer-view";
import MathText from "./math-text";
import styles from "./research-workspace.module.css";

export type JumpChip = Extract<CitationChip, { kind: "jump" }>;

function Chip({ chip, onJump }: { chip: CitationChip; onJump: (chip: JumpChip) => void }) {
  if (chip.kind === "jump") {
    return <button type="button" className={styles.chip} data-kind="jump" aria-label={chipLabel(chip)} title={chip.quote} onClick={() => onJump(chip)}>{chipText(chip)}</button>;
  }
  return <span className={styles.chip} data-kind="unlocated" title={chip.quote}>{chipText(chip)}</span>;
}

function quoteLocation(chip: CitationChip): string {
  if (chip.kind === "jump") return `page ${chip.page}`;
  if (chip.reason === "other_paper") return "another paper";
  return chip.page === null ? "location not found" : `page ${chip.page}, exact location not found`;
}

/**
 * One answer: labeled blocks (plan R10), citation chips, and the quotes behind them. Model text is rendered as
 * plain React text (§11.1); nothing is parsed as HTML or auto-linked. Only its delimited math goes through KaTeX
 * (T0059), and "Show LaTeX source" switches every formula back to its verbatim source.
 */
export default function ResearchAnswer({ view, onJump }: { view: AnswerView; onJump: (chip: JumpChip) => void }) {
  const [showSource, setShowSource] = useState(false);
  const chips = view.blocks.flatMap((block) => block.chips);
  const math = view.blocks.some((block) => hasMath(block.text)) || (view.notAddressed !== null && hasMath(view.notAddressed));
  return (
    <div className={styles.answer} data-outcome={view.outcome}>
      {view.heading && <p className={styles.answerHeading}>{view.heading}</p>}
      {view.warning && <p className={styles.warning}>{view.warning}</p>}
      {math && <button type="button" className={styles.mathToggle} aria-pressed={showSource} onClick={() => setShowSource((shown) => !shown)}>Show LaTeX source</button>}
      {view.notAddressed && <p className={styles.notAddressed}><strong>Not in the paper:</strong> <MathText text={view.notAddressed} showSource={showSource} /></p>}
      {view.blocks.map((block) => (
        <div key={block.key} className={styles.block} data-kind={block.kind}>
          <p className={styles.blockLabel}>{block.label}</p>
          <p className={styles.blockText}>
            <MathText text={block.text} showSource={showSource} />
            {block.chips.length > 0 && <span className={styles.chips}>{block.chips.map((chip) => <Chip key={chip.key} chip={chip} onJump={onJump} />)}</span>}
          </p>
          {block.notes.map((note) => <p key={note} className={styles.blockNote}>{note}</p>)}
        </div>
      ))}
      {view.relatedPassages.length > 0 && <div>
        <p className={styles.blockLabel}>Closest passages the search found</p>
        <ul className={styles.related}>{view.relatedPassages.map((passage) => <li key={passage.key}>{passage.text}</li>)}</ul>
      </div>}
      {chips.length > 0 && <details className={styles.quotes}>
        <summary>Quotes behind the citations ({chips.length})</summary>
        <ol>
          {chips.map((chip) => (
            <li key={chip.key} value={chip.number}>
              <q>{chip.quote}</q> — {quoteLocation(chip)}{chip.source ? ` · ${chip.source}` : ""}
            </li>
          ))}
        </ol>
      </details>}
    </div>
  );
}
