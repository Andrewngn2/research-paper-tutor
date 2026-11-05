import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRelativeTime, paperDisplayName } from "../src/lib/paper-display.ts";

test("splits arXiv titles from identifiers and tidies uploaded filenames", () => {
  assert.deepEqual(paperDisplayName("Attention Is All You Need — 1706.03762v7"), { title: "Attention Is All You Need", detail: "arXiv:1706.03762v7" });
  assert.deepEqual(paperDisplayName("A — B: dashes inside — hep-th/9901001"), { title: "A — B: dashes inside", detail: "arXiv:hep-th/9901001" });
  assert.deepEqual(paperDisplayName("sample-paper.PDF"), { title: "sample-paper", detail: "Uploaded PDF" });
  assert.deepEqual(paperDisplayName("Notes — not an id"), { title: "Notes — not an id", detail: null });
  assert.deepEqual(paperDisplayName(".pdf"), { title: ".pdf", detail: "Uploaded PDF" });
});

test("formats elapsed time relative to now", () => {
  const now = new Date("2026-11-05T12:00:00Z");
  assert.equal(formatRelativeTime("2026-11-05T11:59:30Z", now), "just now");
  assert.equal(formatRelativeTime("2026-11-05T11:55:00Z", now), "5 minutes ago");
  assert.equal(formatRelativeTime("2026-11-04T12:00:00Z", now), "yesterday");
  assert.equal(formatRelativeTime("2026-10-15T12:00:00Z", now), "3 weeks ago");
  assert.equal(formatRelativeTime("not a date", now), "");
});
