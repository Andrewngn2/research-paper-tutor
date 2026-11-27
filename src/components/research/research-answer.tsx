"use client";

import { useEffect, useEffectEvent, useState } from "react";
import StreamText from "../motion/stream-text";
import { hasMath } from "../../lib/math-render";
import { chipLabel, chipText, type AnswerView, type CitationChip } from "./answer-view";
import MathText from "./math-text";
import styles from "./research-workspace.module.css";

export type JumpChip = Extract<CitationChip, { kind: "jump" }>;

function Chip({ chip, onJump }: { chip: CitationChip; onJump: (chip: JumpChip) => void }) {
  if (chip.kind === "jump") {
    return <button type="button" className={styles.chip} data-kind="jump" aria-label={chipLabel(chip)} title={chip.quote} onClick={() => onJump(chip)}><span className={styles.chipNumber}>{chip.number}</span>p.{chip.page}</button>;
  }
  return <span className={styles.chip} data-kind="unlocated" title={chip.quote} aria-label={chipText(chip)}><span className={styles.chipNumber}>{chip.number}</span>{chip.reason === "other_paper" ? "other paper" : "no exact place"}</span>;
}

/** The citation check, as the last tool call of the turn: how many of the answer's quotes were found in this PDF. */
function CitationCheck({ chips }: { chips: readonly CitationChip[] }) {
  const placed = chips.filter((chip) => chip.kind === "jump").length;
  const unplaced = chips.length - placed;
  return (
    <p className={styles.toolCall} data-state="done">
      <span className={styles.stepName}>Checked the citations</span>
      <span className={styles.toolResult}>
        {chips.length === 0 ? "No quotes to check in this answer" : `${placed} of ${chips.length} quote${chips.length === 1 ? "" : "s"} found in the PDF${unplaced > 0 ? `, ${unplaced} without an exact place` : ""}`}
      </span>
    </p>
  );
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
export default function ResearchAnswer({ view, onJump, streaming = false, speed = 1, onFinished }: {
  view: AnswerView; onJump: (chip: JumpChip) => void;
  /** Write the answer out piece by piece: the not-in-paper note, then each block in turn, each block's citations once
   * its text is out, then the quotes. Math renders when its block finishes (half-written formulas would not parse). */
  streaming?: boolean; speed?: number; onFinished?: () => void;
}) {
  const [showSource, setShowSource] = useState(false);
  // How many pieces (the not-in-paper note, then the blocks) have finished writing out.
  const pieceCount = (view.notAddressed ? 1 : 0) + view.blocks.length;
  const [written, setWritten] = useState(streaming ? 0 : pieceCount);
  const settled = written >= pieceCount;
  const notifyFinished = useEffectEvent(() => onFinished?.());
  useEffect(() => { if (streaming && settled) notifyFinished(); }, [streaming, settled]);
  const nextPiece = () => setWritten((count) => count + 1);
  const noteOffset = view.notAddressed ? 1 : 0;
  const chips = view.blocks.flatMap((block) => block.chips);
  const math = view.blocks.some((block) => hasMath(block.text)) || (view.notAddressed !== null && hasMath(view.notAddressed));
  return (
    <div className={styles.answer} data-outcome={view.outcome}>
      {view.heading && <p className={styles.answerHeading}>{view.heading}</p>}
      {view.warning && <p className={styles.warning}>{view.warning}</p>}
      {math && settled && <button type="button" className={styles.mathToggle} aria-pressed={showSource} onClick={() => setShowSource((shown) => !shown)}>Show LaTeX source</button>}
      {view.notAddressed && (written > 0
        ? <p className={styles.notAddressed}><strong>Not in the paper:</strong> <MathText text={view.notAddressed} showSource={showSource} /></p>
        : <StreamText className={styles.notAddressed} text={`Not in the paper: ${view.notAddressed}`} play speed={speed} onDone={nextPiece} />)}
      {view.blocks.map((block, index) => {
        const piece = index + noteOffset;
        if (piece > written) return null;
        const writing = piece === written;
        return (
          <div key={block.key} className={styles.block} data-kind={block.kind} data-writing={writing || undefined}>
            <p className={styles.blockLabel}>{block.label}</p>
            {writing
              ? <StreamText className={styles.blockText} text={block.text} play speed={speed} onDone={nextPiece} />
              : <p className={styles.blockText}>
                <MathText text={block.text} showSource={showSource} />
                {block.chips.length > 0 && <span className={styles.chips}>{block.chips.map((chip) => <Chip key={chip.key} chip={chip} onJump={onJump} />)}</span>}
              </p>}
            {!writing && block.notes.map((note) => <p key={note} className={styles.blockNote}>{note}</p>)}
          </div>
        );
      })}
      {settled && view.relatedPassages.length > 0 && <div>
        <p className={styles.blockLabel}>Closest passages the search found</p>
        <ul className={styles.related}>{view.relatedPassages.map((passage) => <li key={passage.key}>{passage.text}</li>)}</ul>
      </div>}
      {settled && view.outcome !== "insufficient_evidence" && <CitationCheck chips={chips} />}
      {settled && chips.length > 0 && <details className={styles.quotes}>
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
