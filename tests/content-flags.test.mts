import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SavedAttempt } from "../src/lib/attempts.ts";
import {
  ContentFlagSchema, FLAG_NOTE_MAX, FlagListQuerySchema, FlagTargetSchema, SaveFlagRequestSchema,
  findGradedAttemptId, flagKey, generationItemCount, generationKindFor,
} from "../src/lib/content-flags.ts";

const paperId = "a".repeat(64);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const base = { paperId, sectionId: "section-2", itemKind: "lesson_question", sourceId: uuid(1), itemIndex: 1 } as const;

test("accepts a flag with a reason, trims the note and stores a blank note as none", () => {
  const saved = SaveFlagRequestSchema.parse({ ...base, reason: "wrong", note: "  Option B is also supported.  " });
  assert.equal(saved.note, "Option B is also supported.");
  assert.equal(SaveFlagRequestSchema.parse({ ...base, reason: "confusing", note: "   " }).note, null);
  assert.equal(SaveFlagRequestSchema.parse({ ...base, reason: "confusing", note: null }).note, null);
});

test("limits the note to 500 characters after trimming", () => {
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, reason: "wrong", note: "x".repeat(FLAG_NOTE_MAX) }).success, true);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, reason: "wrong", note: ` ${"x".repeat(FLAG_NOTE_MAX)} ` }).success, true);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, reason: "wrong", note: "x".repeat(FLAG_NOTE_MAX + 1) }).success, false);
});

test("rejects unknown reasons, kinds, malformed references and extra fields such as copied text", () => {
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, reason: "offensive", note: null }).success, false);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, itemKind: "synthesis", reason: "wrong", note: null }).success, false);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, sourceId: "not-a-uuid", reason: "wrong", note: null }).success, false);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, paperId: "paper-1", reason: "wrong", note: null }).success, false);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, itemIndex: -1, reason: "wrong", note: null }).success, false);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, itemIndex: 1.5, reason: "wrong", note: null }).success, false);
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, reason: "wrong", note: null, answer: "My answer" }).success, false, "strict: no answer text");
  assert.equal(SaveFlagRequestSchema.safeParse({ ...base, reason: "wrong", note: null, quote: "Paper text" }).success, false, "strict: no paper text");
});

test("single-item kinds always use index 0; generation kinds pick an item by index", () => {
  for (const itemKind of ["grading_feedback", "reader_answer"] as const) {
    assert.equal(FlagTargetSchema.safeParse({ ...base, itemKind, itemIndex: 0 }).success, true);
    assert.equal(FlagTargetSchema.safeParse({ ...base, itemKind, itemIndex: 2 }).success, false);
    assert.equal(SaveFlagRequestSchema.safeParse({ ...base, itemKind, itemIndex: 1, reason: "wrong", note: null }).success, false);
    assert.equal(generationKindFor(itemKind), null);
  }
  assert.equal(generationKindFor("lesson_term"), "guide");
  assert.equal(generationKindFor("lesson_question"), "guide");
  assert.equal(generationKindFor("checkpoint_question"), "questions");
  assert.equal(FlagTargetSchema.safeParse({ ...base, itemKind: "checkpoint_question", itemIndex: 3 }).success, true);
});

test("the item key is stable and distinguishes kind, source and position", () => {
  assert.equal(flagKey(base), `lesson_question:${uuid(1)}:1`);
  const keys = new Set([flagKey(base), flagKey({ ...base, itemIndex: 0 }), flagKey({ ...base, itemKind: "lesson_term" }), flagKey({ ...base, sourceId: uuid(2) })]);
  assert.equal(keys.size, 4);
});

test("list queries need a saved paper ID and a section", () => {
  assert.equal(FlagListQuerySchema.safeParse({ paperId, sectionId: "s1" }).success, true);
  assert.equal(FlagListQuerySchema.safeParse({ paperId: null, sectionId: "s1" }).success, false);
  assert.equal(FlagListQuerySchema.safeParse({ paperId, sectionId: "" }).success, false);
});

test("saved flags round-trip through the response schema", () => {
  const flag = { ...base, reason: "confusing", note: null, updatedAt: "2026-11-06T12:00:00.000+00:00" };
  assert.deepEqual(ContentFlagSchema.parse(flag), flag);
});

test("counts flaggable items in saved generations", () => {
  const term = { term: "x" };
  const lesson = { beginner: { essentialTerms: [term, term], moreTerms: [term, term, term], questions: [{}, {}] } };
  assert.equal(generationItemCount("lesson_term", lesson), 5, "essential terms first, then extra terms");
  assert.equal(generationItemCount("lesson_question", lesson), 2);
  assert.equal(generationItemCount("lesson_question", { objective: {} }), 0, "older guide without a lesson");
  assert.equal(generationItemCount("checkpoint_question", { questions: [{}, {}, {}, {}] }), 4);
  assert.equal(generationItemCount("checkpoint_question", lesson), 0);
  assert.equal(generationItemCount("reader_answer", lesson), 0);
});

const attempt = (id: number, overrides: Partial<SavedAttempt> = {}): SavedAttempt => ({
  id: uuid(id),
  paper: { id: paperId, filename: "paper.pdf" },
  section: { id: "section-2", title: "Method", order: 2 },
  question: "Why does the method use two passes?",
  answer: "To check the first pass.",
  grade: { score: 1, maxScore: 2, feedback: "Partly right so far.", correctConcepts: [], missingConcepts: [], misconceptions: [] },
  createdAt: "2026-11-06T10:00:00.000Z",
  ...overrides,
});

test("finds the saved attempt behind the grade on screen, newest first", () => {
  const match = { paperId, sectionId: "section-2", question: "Why does the method use two passes?", answer: "  To check the first pass. " };
  const attempts = [
    attempt(1),
    attempt(2, { createdAt: "2026-11-06T11:00:00.000Z" }),
    attempt(3, { answer: "A different answer.", createdAt: "2026-11-06T12:00:00.000Z" }),
    attempt(4, { section: { id: "section-3", title: "Results", order: 3 }, createdAt: "2026-11-06T12:00:00.000Z" }),
    attempt(5, { paper: { id: "b".repeat(64), filename: "other.pdf" }, createdAt: "2026-11-06T12:00:00.000Z" }),
  ];
  assert.equal(findGradedAttemptId(attempts, match), uuid(2));
  assert.equal(findGradedAttemptId(attempts, { ...match, question: "Another question entirely?" }), null);
  assert.equal(findGradedAttemptId(attempts, { ...match, answer: null }), null, "ungraded answers have no attempt");
  assert.equal(findGradedAttemptId([], match), null, "not saved yet");
});

test("the migration keeps flags owner-scoped, service-role only and free of copied content", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261106120000_content_flags.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table public\.content_flags enable row level security;/);
  assert.match(sql, /revoke all on public\.content_flags from public, anon, authenticated;/);
  assert.match(sql, /grant select, insert, update, delete on public\.content_flags to service_role;/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated)/i);
  assert.doesNotMatch(sql, /create policy/i, "no browser-role policies");
  assert.match(sql, /unique \(user_id, item_kind, source_id, item_index\)/, "one flag per user per item");
  assert.match(sql, /references public\.paper_workspaces\(user_id, id\) on delete cascade/);
  assert.match(sql, /char_length\(note\) between 1 and 500/);
  for (const column of ["question", "answer", "quote", "content", "feedback"]) {
    assert.doesNotMatch(sql, new RegExp(`^\\s+${column}\\s`, "m"), `no ${column} column`);
  }
});
