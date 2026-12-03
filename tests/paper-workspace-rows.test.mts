import assert from "node:assert/strict";
import test from "node:test";

import { initialWorkspaceProgress } from "../src/lib/paper-workspaces.ts";
import {
  LEARNING_COLUMNS, RECORD_COLUMNS, WORKSPACE_COLUMNS, learningPaperFromRow, recordFromRow, workspaceFromRow,
} from "../src/lib/paper-workspace-rows.ts";
import { researchPaperFromPdf } from "../src/lib/research-paper.ts";

const text = [
  "Abstract",
  "We study how sharing research data relates to later citations across many journals and fields of science.",
  "1 Introduction",
  "Papers that link to their data are cited more often than comparable papers without a data link in our sample.",
].join("\n");
const { sections, metadata } = researchPaperFromPdf("paper.pdf", text);
const summary = { id: "a".repeat(64), filename: "paper.pdf", pdf_path: null, created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-02T10:00:00.000Z", revision: 3 };
const fullRow = { ...summary, extracted_text: text, sections, progress: initialWorkspaceProgress(sections), paper_metadata: metadata };
const columns = (list: string) => list.split(",");

test("only the full workspace read selects the extracted text (T0125)", () => {
  assert.ok(columns(WORKSPACE_COLUMNS).includes("extracted_text"));
  assert.ok(!columns(LEARNING_COLUMNS).includes("extracted_text"));
  assert.ok(!columns(RECORD_COLUMNS).includes("extracted_text"));
  assert.deepEqual(columns(RECORD_COLUMNS), ["id", "filename", "pdf_path", "created_at", "updated_at", "revision"]);
  for (const column of ["sections", "progress", "paper_metadata", "revision", "updated_at"]) assert.ok(columns(LEARNING_COLUMNS).includes(column), column);
  for (const column of ["sections", "progress", "paper_metadata"]) assert.ok(!columns(RECORD_COLUMNS).includes(column), column);
});

test("a learning read parses without the text and matches the full read apart from it", () => {
  const learningRow: Record<string, unknown> = { ...fullRow };
  delete learningRow.extracted_text;
  const learning = learningPaperFromRow(learningRow);
  const { text: fullText, ...full } = workspaceFromRow(fullRow);
  assert.equal(fullText, text);
  assert.equal("text" in learning, false);
  assert.deepEqual(learning, full);
});

test("a record read gives ownership and PDF state only", () => {
  assert.deepEqual(recordFromRow({ ...summary, pdf_path: "user/paper.pdf" }), {
    id: summary.id, filename: "paper.pdf", hasPdf: true, createdAt: summary.created_at, updatedAt: summary.updated_at, revision: 3,
  });
  assert.equal(recordFromRow(summary).hasPdf, false);
});

test("the library cursor carries the last paper's update time and id (T0128)", async () => {
  const { decodeLibraryCursor, encodeLibraryCursor, libraryAfterFilter } = await import("../src/lib/paper-workspace-rows.ts");
  const last = { updatedAt: "2026-12-02T10:00:00.123456+00:00", id: "c".repeat(64) };
  const cursor = encodeLibraryCursor(last);
  assert.match(cursor, /^[A-Za-z0-9_-]+$/, "safe in a URL without escaping");
  assert.deepEqual(decodeLibraryCursor(cursor), last);

  // Old id-only cursors, and anything malformed, are refused so the client reloads the first page.
  assert.equal(decodeLibraryCursor("c".repeat(64)), null);
  assert.equal(decodeLibraryCursor(""), null);
  assert.equal(decodeLibraryCursor(encodeLibraryCursor({ updatedAt: "yesterday", id: "c".repeat(64) })), null);
  assert.equal(decodeLibraryCursor(encodeLibraryCursor({ updatedAt: last.updatedAt, id: "not-a-paper" })), null);

  // Newest first: the next page is strictly older, or as old with a smaller id.
  assert.equal(libraryAfterFilter(last), `updated_at.lt."${last.updatedAt}",and(updated_at.eq."${last.updatedAt}",id.lt.${last.id})`);
});
