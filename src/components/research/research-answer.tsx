"use client";

import { useState } from "react";
import StreamText from "../motion/stream-text";
import { hasMath, mathToPlainText } from "../../lib/math-render";
import { chipLabel, chipText, type AnswerView, type CitationChip } from "./answer-view";
import MathText from "./math-text";
import hx from "../harness/harness.module.css";
import { ToolRow } from "../harness/turns";
import styles from "./research-workspace.module.css";

export type JumpChip = Extract<CitationChip, { kind: "jump" }>;

function Chip({ chip, onJump }: { chip: CitationChip; onJump: (chip: JumpChip) => void }) {
  if (chip.kind === "jump") {
    return <button type="button" className={styles.chip} data-kind="jump" aria-label={chipLabel(chip)} title={chip.quote} onClick={() => onJump(chip)}><span className={styles.chipNumber}>{chip.number}</span>p.{chip.page}</button>;
  }
  return <span className={styles.chip} data-kind="unlocated" title={chip.quote} aria-label={chipText(chip)}><span className={styles.chipNumber}>{chip.number}</span>{chip.reason === "other_paper" ? "other paper" : "no exact place"}</span>;
}

/** The citation check's result: how many of the answer's quotes were found in this PDF. */
function checkResult(chips: readonly CitationChip[]): string {
  if (chips.length === 0) return "No quotes to check in this answer";
  const placed = chips.filter((chip) => chip.kind === "jump").length;
  const unplaced = chips.length - placed;
  return `${placed} of ${chips.length} quote${chips.length === 1 ? "" : "s"} found in the PDF${unplaced > 0 ? `, ${unplaced} without an exact place` : ""}`;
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
export default function ResearchAnswer({ view, onJump, streaming = false, checking = false }: {
  view: AnswerView; onJump: (chip: JumpChip) => void;
  /** Write the answer out piece by piece: each block in turn, each block's citations once
   * its text is out, then what the paper does not cover, then the quotes. Math renders when its block finishes (half-written formulas would not parse), and shows as plain characters until then. */
  streaming?: boolean;
  /** The answer is in, and its citations are still being checked. */
  checking?: boolean;
}) {
  const [showSource, setShowSource] = useState(false);
  // How many pieces (the blocks, then the not-in-paper note) have finished writing out.
  const pieceCount = (view.notAddressed ? 1 : 0) + view.blocks.length;
  const [written, setWritten] = useState(streaming ? 0 : pieceCount);
  const settled = written >= pieceCount;
  const nextPiece = () => setWritten((count) => count + 1);
  const chips = view.blocks.flatMap((block) => block.chips);
  const math = view.blocks.some((block) => hasMath(block.text)) || (view.notAddressed !== null && hasMath(view.notAddressed));
  return (
    <div className={styles.answer} data-outcome={view.outcome}>
      {view.heading && <p className={styles.answerHeading}>{view.heading}</p>}
      {view.warning && <p className={styles.warning}>{view.warning}</p>}
      {view.blocks.map((block, index) => {
        if (index > written) return null;
        const writing = index === written;
        const sameKind = index > 0 && view.blocks[index - 1]?.label === block.label;
        return (
          <div key={block.key} className={styles.block} data-kind={block.kind} data-writing={writing || undefined}>
            <p className={sameKind ? hx.visuallyHidden : styles.blockLabel}>{block.label}</p>
            {writing
              ? <StreamText className={styles.blockText} text={mathToPlainText(block.text)} play onDone={nextPiece} />
              : <p className={styles.blockText}>
                <MathText text={block.text} showSource={showSource} />
                {block.chips.length > 0 && <span className={styles.chips}>{block.chips.map((chip) => <Chip key={chip.key} chip={chip} onJump={onJump} />)}</span>}
              </p>}
            {!writing && block.notes.map((note) => <p key={note} className={styles.blockNote}>{note}</p>)}
          </div>
        );
      })}
      {view.notAddressed && written >= view.blocks.length && (settled
        ? <p className={styles.notAddressed}><strong>Not in the paper:</strong> <MathText text={view.notAddressed} showSource={showSource} /></p>
        : <StreamText className={styles.notAddressed} text={`Not in the paper: ${mathToPlainText(view.notAddressed)}`} play onDone={nextPiece} />)}
      {settled && view.relatedPassages.length > 0 && <div>
        <p className={styles.blockLabel}>Closest passages the search found</p>
        <ul className={styles.related}>{view.relatedPassages.map((passage) => <li key={passage.key}>{passage.text}</li>)}</ul>
      </div>}
      {settled && view.outcome !== "insufficient_evidence" && (checking
        ? <ToolRow state="running" name="Check citations" result="Comparing every quote with the PDF…" />
        : <ToolRow state="done" name="Check citations" result={checkResult(chips)} more={chips.length > 0 ? { label: `${chips.length} ${chips.length === 1 ? "quote" : "quotes"}`, body: <ol className={styles.quotes}>
          {chips.map((chip) => <li key={chip.key} value={chip.number}><q>{chip.quote}</q> <span>{[quoteLocation(chip), chip.source].filter(Boolean).join(", ")}</span></li>)}
        </ol> } : undefined} />)}
      {math && settled && !checking && <div><button type="button" className={hx.link} onClick={() => setShowSource((shown) => !shown)}>{showSource ? "Show formulas" : "Show LaTeX source"}</button></div>}
    </div>
  );
}
