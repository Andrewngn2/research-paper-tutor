/**
 * How a validated answer is shown (T0053; plan §3.1 R3–R5 and R10, §8.4, §8.5): pure mapping from the delivered
 * `AnswerMessage` to labeled blocks and citation chips, so the rules are testable without a browser.
 *
 * - Every block type has its own visible label, so paper evidence, interpretation, background knowledge and the
 *   user's notes never look alike (R10).
 * - Rejected citations are never shown: they are not support (§8.5).
 * - A `verified` citation becomes a jump chip with its anchor (R5). `element_only` and `unlocated` citations come
 *   from the paper but have no exact location, so they are labeled "location not found" and cannot jump.
 * - `insufficient_evidence` is an explicit "the paper doesn't address this" state, not an answer (R4).
 */
import type { AnswerMessage, CitationResult, PdfTextAnchor, VerifiedAnswerBlock } from "../../lib/research/contracts.ts";
import type { AnswerWarning, EvidenceSummary } from "./ask-state.ts";

export type BlockKind = VerifiedAnswerBlock["type"];

export const BLOCK_LABELS: Record<BlockKind, string> = {
  paper_claim: "From the paper",
  interpretation: "Interpretation",
  background: "Background knowledge, not from the paper",
  user_note_ref: "From your notes",
  uncertainty: "Uncertain",
};

type ChipBase = {
  key: string;
  /** 1-based, numbered across the whole answer in reading order. */
  number: number;
  quote: string;
  /** The evidence item's section or label, when the live stream sent it. */
  source: string | null;
};

export type CitationChip =
  | (ChipBase & { kind: "jump"; page: number; anchor: PdfTextAnchor })
  | (ChipBase & { kind: "unlocated"; page: number | null; reason: "element_only" | "unlocated" | "other_paper" });

export type BlockView = {
  key: string;
  kind: BlockKind;
  label: string;
  text: string;
  chips: CitationChip[];
  /** Visible caveats, for example "Not verified against the paper". */
  notes: string[];
};

export type AnswerView = {
  outcome: AnswerMessage["outcome"];
  /** Shown above the blocks for anything but a full answer. */
  heading: string | null;
  blocks: BlockView[];
  notAddressed: string | null;
  warning: string | null;
  /** For `insufficient_evidence`: the closest passages the search found (from the live stream only). */
  relatedPassages: { key: string; text: string }[];
};

const NOT_VERIFIED_NOTE = "Not verified against the paper: none of its quotes could be confirmed.";
const SUPPORT_UNVERIFIED_NOTE = "A number or formula here was not found in the quoted text. Check the source.";
const NOTE_REF_NOTE = "Refers to your own notes, not to the paper.";

export const UNVERIFIED_CLAIMS_WARNING = "Most of this answer's claims could not be verified against the paper, so it is marked partial. Treat unverified parts with care.";

/** A short, human description of an evidence item: its label, else its section path, with pages. */
export function evidenceSource(item: EvidenceSummary | undefined): string | null {
  if (!item) return null;
  const name = item.label ?? (item.sectionPath && item.sectionPath.length > 0 ? item.sectionPath.join(" › ") : null);
  const pages = item.pages.length === 0 ? null : item.pages.length === 1 ? `p. ${item.pages[0]}` : `pp. ${item.pages[0]}–${item.pages[item.pages.length - 1]}`;
  if (name && pages) return `${name}, ${pages}`;
  return name ?? pages;
}

/**
 * The chips for one block's citations. Rejected citations are dropped. A citation of another paper version than
 * the one in the viewer cannot jump there (a conversation on this page has one paper, so this is defensive).
 */
export function citationChips(citations: readonly CitationResult[], options: { paperVersionId: string; evidence: readonly EvidenceSummary[]; blockKey: string; firstNumber: number }): CitationChip[] {
  const byId = new Map(options.evidence.map((item) => [item.id, item]));
  const chips: CitationChip[] = [];
  citations.forEach((citation, index) => {
    if (citation.status === "rejected") return;
    const base: ChipBase = { key: `${options.blockKey}-c${index}`, number: options.firstNumber + chips.length, quote: citation.quote, source: evidenceSource(byId.get(citation.evidenceId)) };
    if (citation.paperVersionId !== options.paperVersionId) {
      chips.push({ ...base, kind: "unlocated", page: citation.page ?? null, reason: "other_paper" });
    } else if (citation.status === "verified" && citation.anchor && citation.page !== undefined) {
      chips.push({ ...base, kind: "jump", page: citation.page, anchor: citation.anchor });
    } else {
      chips.push({ ...base, kind: "unlocated", page: citation.page ?? null, reason: citation.status === "element_only" ? "element_only" : "unlocated" });
    }
  });
  return chips;
}

function blockNotes(block: VerifiedAnswerBlock): string[] {
  switch (block.type) {
    case "paper_claim":
      return block.supportUnverified ? [SUPPORT_UNVERIFIED_NOTE] : [];
    case "interpretation":
      return [...(block.downgraded ? [NOT_VERIFIED_NOTE] : []), ...(block.supportUnverified ? [SUPPORT_UNVERIFIED_NOTE] : [])];
    case "user_note_ref":
      return [NOTE_REF_NOTE];
    case "background":
    case "uncertainty":
      return [];
  }
}

function headingFor(outcome: AnswerMessage["outcome"]): string | null {
  if (outcome === "insufficient_evidence") return "The paper doesn't address this";
  if (outcome === "partial") return "Partial answer";
  return null;
}

/** The whole answer as shown. `evidence` is the live stream's evidence list, empty for a stored message. */
export function answerView(answer: AnswerMessage, options: { paperVersionId: string; warning?: AnswerWarning | null; evidence?: readonly EvidenceSummary[] }): AnswerView {
  const evidence = options.evidence ?? [];
  let nextNumber = 1;
  const blocks = answer.blocks.map((block, index): BlockView => {
    const key = `${answer.id}-b${index}`;
    const chips = block.type === "paper_claim" || block.type === "interpretation"
      ? citationChips(block.citations, { paperVersionId: options.paperVersionId, evidence, blockKey: key, firstNumber: nextNumber })
      : [];
    nextNumber += chips.length;
    return { key, kind: block.type, label: BLOCK_LABELS[block.type], text: block.text, chips, notes: blockNotes(block) };
  });
  const insufficient = answer.outcome === "insufficient_evidence";
  return {
    outcome: answer.outcome,
    heading: headingFor(answer.outcome),
    blocks,
    notAddressed: answer.notAddressed ?? null,
    warning: options.warning === "unverified_claims" ? UNVERIFIED_CLAIMS_WARNING : null,
    relatedPassages: insufficient
      ? evidence.flatMap((item) => {
        const text = evidenceSource(item);
        return text ? [{ key: item.id, text }] : [];
      })
      : [],
  };
}

/** The chip's visible text. */
export function chipText(chip: CitationChip): string {
  if (chip.kind === "jump") return `${chip.number} · p. ${chip.page}`;
  if (chip.reason === "other_paper") return `${chip.number} · another paper`;
  return `${chip.number} · location not found`;
}

/** The chip's accessible name, which includes the start of the quote. */
export function chipLabel(chip: CitationChip): string {
  const quote = chip.quote.length > 80 ? `${chip.quote.slice(0, 80)}…` : chip.quote;
  if (chip.kind === "jump") return `Citation ${chip.number}: show page ${chip.page} in the PDF. Quote: “${quote}”`;
  const where = chip.reason === "other_paper" ? "it is in another paper" : chip.page === null ? "its location in the PDF was not found" : `its exact location on page ${chip.page} was not found`;
  return `Citation ${chip.number}: ${where}. Quote: “${quote}”`;
}
