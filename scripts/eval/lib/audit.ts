/**
 * The owner audit sheet of a generation sample (plan §12.3: correctness owner-graded 0/1/2; citation support
 * precision = supported citations / shown citations, from the owner audit) and its scoring.
 *
 * The CSV has one `answer` row per item (the owner fills `owner_correctness`: 0, 1 or 2) and one `citation` row per
 * **shown** citation, that is every accepted (not rejected) citation of a paper_claim or interpretation block (the
 * owner fills `owner_support`: supported, partial or unsupported). Rejected citations are never displayed (§8.5), so
 * they are not audited; they are counted automatically.
 */
import type { AnswerMessage } from "../../../src/lib/research/contracts.ts";

export const AUDIT_COLUMNS = [
  "row_type", "item_id", "category", "question", "gold_short_answer", "outcome", "block", "block_type", "block_text",
  "citation", "evidence_id", "status", "page", "quote", "quote_overlaps_gold", "owner_correctness", "owner_support", "owner_notes",
] as const;
export type AuditColumn = (typeof AUDIT_COLUMNS)[number];
export type AuditRow = Record<AuditColumn, string>;

export function emptyAuditRow(): AuditRow {
  return {
    row_type: "", item_id: "", category: "", question: "", gold_short_answer: "", outcome: "", block: "", block_type: "", block_text: "",
    citation: "", evidence_id: "", status: "", page: "", quote: "", quote_overlaps_gold: "", owner_correctness: "", owner_support: "", owner_notes: "",
  };
}

export const SUPPORT_VALUES = ["supported", "partial", "unsupported"] as const;
export const CORRECTNESS_VALUES = ["0", "1", "2"] as const;

// ---------------------------------------------------------------------------------------------------------------
// CSV (RFC 4180: comma separated, CRLF or LF, fields quoted when they contain a comma, quote or newline)
// ---------------------------------------------------------------------------------------------------------------

export function csvField(value: string): string {
  return /[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(rows: readonly AuditRow[]): string {
  return [AUDIT_COLUMNS.join(","), ...rows.map((row) => AUDIT_COLUMNS.map((column) => csvField(row[column])).join(","))].join("\n") + "\n";
}

/** Parses RFC 4180 CSV into records of strings. Throws on an unterminated quoted field. */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;
  const source = text.replace(/^﻿/, "");
  while (index < source.length) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index += 2; continue; }
      if (char === '"') { quoted = false; index += 1; continue; }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"' && field.length === 0) { quoted = true; index += 1; continue; }
    if (char === ",") { record.push(field); field = ""; index += 1; continue; }
    if (char === "\r" || char === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      index += char === "\r" && source[index + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += char;
    index += 1;
  }
  if (quoted) throw new Error("Unterminated quoted field in the CSV.");
  if (field.length > 0 || record.length > 0) { record.push(field); records.push(record); }
  return records.filter((row) => !(row.length === 1 && row[0] === ""));
}

/** Parses an audit sheet, checking the header and every row's width. */
export function parseAuditCsv(text: string): AuditRow[] {
  const [header, ...records] = parseCsv(text);
  if (!header || header.join(",") !== AUDIT_COLUMNS.join(",")) throw new Error(`The audit sheet header must be: ${AUDIT_COLUMNS.join(",")}`);
  return records.map((record, index) => {
    if (record.length !== AUDIT_COLUMNS.length) throw new Error(`Audit row ${index + 2} has ${record.length} fields, not ${AUDIT_COLUMNS.length}.`);
    const row = emptyAuditRow();
    AUDIT_COLUMNS.forEach((column, position) => { row[column] = record[position]; });
    return row;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Building and scoring
// ---------------------------------------------------------------------------------------------------------------

export type AuditItem = {
  id: string;
  category: string;
  question: string;
  shortAnswer: string;
  message: AnswerMessage;
  /** Per block, per citation (same indexes as the message): whether the cited location overlaps a gold span. */
  goldOverlap: Array<Array<boolean | null>>;
};


export function auditRows(items: readonly AuditItem[]): AuditRow[] {
  return items.flatMap((item) => {
    const base = { item_id: item.id, category: item.category };
    const rows: AuditRow[] = [{ ...emptyAuditRow(), ...base, row_type: "answer", question: item.question, gold_short_answer: item.shortAnswer, outcome: item.message.outcome }];
    item.message.blocks.forEach((block, blockIndex) => {
      if (block.type !== "paper_claim" && block.type !== "interpretation") return;
      block.citations.forEach((citation, citationIndex) => {
        if (citation.status === "rejected") return;
        const overlap = item.goldOverlap[blockIndex]?.[citationIndex];
        rows.push({
          ...emptyAuditRow(), ...base, row_type: "citation", outcome: item.message.outcome, block: String(blockIndex + 1), block_type: block.type,
          block_text: block.text, citation: String(citationIndex + 1), evidence_id: citation.evidenceId, status: citation.status,
          page: citation.page === undefined ? "" : String(citation.page), quote: citation.quote,
          quote_overlaps_gold: overlap === null || overlap === undefined ? "n/a" : overlap ? "yes" : "no",
        });
      });
    });
    return rows;
  });
}

export type AuditScore = {
  items: number;
  answersJudged: number;
  /** Mean owner correctness over judged answers, on the 0–2 scale. */
  meanCorrectness: number | null;
  shownCitations: number;
  supported: number;
  partial: number;
  unsupported: number;
  unjudged: number;
  /** Supported / judged (partial counts as not supported); null with nothing judged. */
  supportPrecision: number | null;
  /** Rows with a value that is not one of the allowed judgements (they count as unjudged). */
  invalid: Array<{ row: number; column: AuditColumn; value: string }>;
};

export function scoreAudit(rows: readonly AuditRow[]): AuditScore {
  const invalid: AuditScore["invalid"] = [];
  let answersJudged = 0;
  let correctnessSum = 0;
  let supported = 0;
  let partial = 0;
  let unsupported = 0;
  let unjudged = 0;
  rows.forEach((row, index) => {
    if (row.row_type === "answer") {
      const value = row.owner_correctness.trim();
      if (value === "") return;
      if (!(CORRECTNESS_VALUES as readonly string[]).includes(value)) { invalid.push({ row: index + 2, column: "owner_correctness", value }); return; }
      answersJudged += 1;
      correctnessSum += Number(value);
      return;
    }
    if (row.row_type !== "citation") { invalid.push({ row: index + 2, column: "row_type", value: row.row_type }); return; }
    const value = row.owner_support.trim().toLowerCase();
    if (value === "supported") supported += 1;
    else if (value === "partial") partial += 1;
    else if (value === "unsupported") unsupported += 1;
    else {
      unjudged += 1;
      if (value !== "") invalid.push({ row: index + 2, column: "owner_support", value });
    }
  });
  const judged = supported + partial + unsupported;
  return {
    items: rows.filter((row) => row.row_type === "answer").length,
    answersJudged,
    meanCorrectness: answersJudged === 0 ? null : correctnessSum / answersJudged,
    shownCitations: judged + unjudged,
    supported, partial, unsupported, unjudged,
    supportPrecision: judged === 0 ? null : supported / judged,
    invalid,
  };
}
