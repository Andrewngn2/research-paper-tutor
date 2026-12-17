import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  AnswerMessageSchema, MessageEventSchema, ResearchMessageSchema,
  type AnswerMessage, type CitationResult, type IngestionStatus, type MessageEvent, type PdfTextAnchor, type ResearchMessage,
} from "../src/lib/research/contracts.ts";
import { isResearchWorkspaceEnabled } from "../src/lib/research/workspace-flag.ts";
import { MessageStreamFormatError, readMessageEvents } from "../src/components/research/message-stream.ts";
import { EMPTY_CHAT, RECOVERY_TIMEOUT_ERROR, STREAM_LOST_ERROR, chatReducer, isAskActive, type ChatAction, type ChatState } from "../src/components/research/ask-state.ts";
import { BLOCK_LABELS, UNVERIFIED_CLAIMS_WARNING, answerView, chipLabel, chipText, citationChips, evidenceSource } from "../src/components/research/answer-view.ts";
import {
  FAST_POLL_MS, INGESTION_STAGES, MAX_EASED, SLOW_POLL_MS, formatElapsed, ingestionProgress, ingestionStatusText, isJobFinished, paperStatusText, pollDelayMs, readinessText, shouldStopPolling,
} from "../src/components/research/ingestion-view.ts";
import { isAbortError, pollUntil, wait, type PollClock } from "../src/components/research/polling.ts";
import { ResearchRequestError, fetchPaper, postQuestion } from "../src/components/research/research-api.ts";

const PV = "00000000-0000-4000-8000-000000000001";
const OTHER_PV = "00000000-0000-4000-8000-000000000002";
const MESSAGE_ID = "00000000-0000-4000-8000-00000000000a";
const REQUEST_ID = "00000000-0000-4000-8000-00000000000b";
const CONVERSATION_ID = "00000000-0000-4000-8000-00000000000c";
const JOB_ID = "00000000-0000-4000-8000-00000000000d";
const BUILD_ID = "00000000-0000-4000-8000-00000000000e";
const SHA = "a".repeat(64);

const anchor: PdfTextAnchor = {
  type: "pdf_text", schemaVersion: 1, paperVersionId: PV, pdfSha256: SHA, extractorVersion: "pdfjs-6.4.299/pt-v1",
  segments: [{ page: 4, start: 1830, end: 1902, quads: [[108, 412.3, 504, 423.1]] }],
  exact: "We suspect that for large values of d_k, the dot products grow large", prefix: "", suffix: "",
};

const verified: CitationResult = {
  evidenceId: "E1", quote: "We suspect that for large values of d_k, the dot products grow large", status: "verified",
  paperVersionId: PV, buildId: BUILD_ID, elementIds: ["el_000012"], page: 4, anchor,
};
const unlocated: CitationResult = { evidenceId: "E2", quote: "the softmax function into regions", status: "unlocated", paperVersionId: PV, buildId: BUILD_ID, elementIds: [] };
const elementOnly: CitationResult = { evidenceId: "E3", quote: "Table 2 summarizes our results", status: "element_only", paperVersionId: PV, buildId: BUILD_ID, elementIds: ["el_000040"], page: 8 };
const rejected: CitationResult = { evidenceId: "E9", quote: "a quote the model invented here", status: "rejected", reason: "quote_not_found", elementIds: [] };

const answer: AnswerMessage = AnswerMessageSchema.parse({
  id: MESSAGE_ID,
  outcome: "answered",
  blocks: [
    { type: "paper_claim", text: "The scores are divided by √d_k.", citations: [verified, rejected, unlocated] },
    { type: "interpretation", text: "Intuitively, this keeps gradients usable.", citations: [elementOnly], downgraded: true, supportUnverified: true },
    { type: "background", text: "Softmax saturation is general." },
    { type: "user_note_ref", text: "You noted this earlier.", noteIds: ["U1"] },
    { type: "uncertainty", text: "The paper does not measure this directly." },
  ],
});

const evidence = [
  { id: "E1", label: "Eq. (1)", pages: [4] },
  { id: "E2", pages: [5, 6], sectionPath: ["3 Model", "3.2 Attention"] },
];

function message(overrides: Partial<ResearchMessage> = {}): ResearchMessage {
  return ResearchMessageSchema.parse({
    id: MESSAGE_ID, conversationId: CONVERSATION_ID, requestId: REQUEST_ID, ordinal: 1, mode: "ask", depth: "standard",
    question: "Why divide by √d_k?", status: "complete", answer, error: null, createdAt: "2026-11-18T10:00:00Z", completedAt: "2026-11-18T10:00:05Z",
    ...overrides,
  });
}

function streamOf(text: string, chunkSize = 1): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += chunkSize) controller.enqueue(bytes.slice(index, index + chunkSize));
      controller.close();
    },
  });
}

function ndjson(events: unknown[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

const acceptedEvent: MessageEvent = { type: "accepted", messageId: MESSAGE_ID, requestId: REQUEST_ID, status: "pending", replayed: false };
const fullStream: MessageEvent[] = [
  acceptedEvent,
  { type: "progress", stage: "retrieving" },
  { type: "evidence", items: evidence },
  { type: "progress", stage: "generating" },
  { type: "progress", stage: "validating" },
  { type: "complete", message: answer },
];

function run(state: ChatState, actions: ChatAction[]): ChatState {
  return actions.reduce(chatReducer, state);
}

describe("research workspace flag", () => {
  it("is on unless set to \"false\"", () => {
    for (const value of [undefined, "", "true", "1", "TRUE", "yes"]) assert.equal(isResearchWorkspaceEnabled({ RESEARCH_WORKSPACE_ENABLED: value }), true, String(value));
    for (const value of ["false", "FALSE", " false "]) assert.equal(isResearchWorkspaceEnabled({ RESEARCH_WORKSPACE_ENABLED: value }), false, value);
  });
});

describe("NDJSON message stream", () => {
  it("reads events split byte by byte, including multi-byte UTF-8, blank lines and a last line without a newline", async () => {
    const events: MessageEvent[] = [];
    await readMessageEvents(streamOf(`${ndjson(fullStream.slice(0, 3))}\n\n${ndjson(fullStream.slice(3))}`, 1), (event) => events.push(event));
    assert.deepEqual(events.map((event) => event.type), ["accepted", "progress", "evidence", "progress", "progress", "complete"]);
    const complete = events.at(-1);
    assert.ok(complete?.type === "complete");
    assert.equal(complete.message.blocks[0].text, "The scores are divided by √d_k.");
  });

  it("delivers events progressively, before the stream ends", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(`${JSON.stringify(acceptedEvent)}\n`));
        await gate;
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: "complete", message: answer })}\n`));
        controller.close();
      },
    });
    const seen: string[] = [];
    const reading = readMessageEvents(body, (event) => {
      seen.push(event.type);
      if (event.type === "accepted") release();
    });
    await reading;
    assert.deepEqual(seen, ["accepted", "complete"]);
  });

  it("rejects non-JSON lines, unknown events and invalid answers", async () => {
    await assert.rejects(readMessageEvents(streamOf("not json\n"), () => {}), MessageStreamFormatError);
    await assert.rejects(readMessageEvents(streamOf('{"type":"surprise"}\n'), () => {}), MessageStreamFormatError);
    await assert.rejects(readMessageEvents(streamOf(JSON.stringify({ type: "complete", message: { ...answer, blocks: [] } })), () => {}), MessageStreamFormatError);
  });
});

describe("chat reducer", () => {
  const start: ChatAction = { type: "ask_started", requestId: REQUEST_ID, question: "Why divide by √d_k?" };

  it("follows a full stream from sending to complete", () => {
    let state = run(EMPTY_CHAT, [start]);
    assert.equal(state.asked[0].phase, "sending");
    assert.equal(isAskActive(state.asked[0]), true);
    state = run(state, fullStream.slice(0, 3).map((event) => ({ type: "ask_event", requestId: REQUEST_ID, event })));
    assert.equal(state.asked[0].phase, "streaming");
    assert.equal(state.asked[0].messageId, MESSAGE_ID);
    assert.equal(state.asked[0].stage, "retrieving");
    assert.deepEqual(state.asked[0].evidence, evidence);
    state = run(state, fullStream.slice(3).map((event) => ({ type: "ask_event", requestId: REQUEST_ID, event })));
    assert.equal(state.asked[0].phase, "complete");
    assert.equal(state.asked[0].answer?.id, MESSAGE_ID);
    assert.equal(state.asked[0].stage, null);
    assert.equal(isAskActive(state.asked[0]), false);
    // Late events after a final one change nothing.
    const after = chatReducer(state, { type: "ask_event", requestId: REQUEST_ID, event: { type: "progress", stage: "generating" } });
    assert.equal(after, state);
  });

  it("keeps the warning and maps error events, with CANCELLED as cancelled", () => {
    const warned = run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: { type: "complete", message: { ...answer, outcome: "partial" }, warning: "unverified_claims" } }]);
    assert.equal(warned.asked[0].warning, "unverified_claims");
    const limited = run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: { type: "error", code: "AI_USAGE_LIMIT_REACHED", error: "AI use is temporarily limited.", retryAfterSeconds: 120 } }]);
    assert.equal(limited.asked[0].phase, "failed");
    assert.deepEqual(limited.asked[0].error, { code: "AI_USAGE_LIMIT_REACHED", error: "AI use is temporarily limited.", retryAfterSeconds: 120 });
    const cancelled = run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: { type: "error", code: "CANCELLED", error: "Cancelled." } }]);
    assert.equal(cancelled.asked[0].phase, "cancelled");
  });

  it("recovers a stream that ends after acceptance by reading the stored message", () => {
    let state = run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: { ...acceptedEvent, replayed: true } }, { type: "ask_stream_ended", requestId: REQUEST_ID }]);
    assert.equal(state.asked[0].phase, "recovering");
    assert.equal(state.asked[0].replayed, true);
    assert.equal(isAskActive(state.asked[0]), true);
    const pending = message({ status: "pending", answer: null, completedAt: null });
    assert.equal(chatReducer(state, { type: "ask_recovered", requestId: REQUEST_ID, message: pending }), state);
    state = chatReducer(state, { type: "ask_recovered", requestId: REQUEST_ID, message: message() });
    assert.equal(state.asked[0].phase, "complete");
    assert.equal(state.asked[0].answer?.blocks.length, 5);
    const failed = chatReducer(run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: acceptedEvent }, { type: "ask_stream_ended", requestId: REQUEST_ID }]), {
      type: "ask_recovered", requestId: REQUEST_ID, message: message({ status: "failed", answer: null, error: { code: "INTERRUPTED", error: "The answer was interrupted." } }),
    });
    assert.equal(failed.asked[0].phase, "failed");
    assert.equal(failed.asked[0].error?.code, "INTERRUPTED");
    const gaveUp = chatReducer(run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: acceptedEvent }, { type: "ask_stream_ended", requestId: REQUEST_ID }]), { type: "ask_recovery_gave_up", requestId: REQUEST_ID });
    assert.deepEqual(gaveUp.asked[0].error, RECOVERY_TIMEOUT_ERROR);
  });

  it("marks a request lost before acceptance as interrupted and retries it with the same requestId", () => {
    let state = run(EMPTY_CHAT, [start, { type: "ask_stream_ended", requestId: REQUEST_ID }]);
    assert.equal(state.asked[0].phase, "interrupted");
    assert.deepEqual(state.asked[0].error, STREAM_LOST_ERROR);
    state = chatReducer(state, { type: "ask_retried", requestId: REQUEST_ID });
    assert.equal(state.asked[0].phase, "sending");
    assert.equal(state.asked[0].requestId, REQUEST_ID);
    assert.equal(state.asked[0].error, null);
    assert.equal(state.asked.length, 1);
    const refused = run(EMPTY_CHAT, [start, { type: "ask_request_failed", requestId: REQUEST_ID, error: { code: "PAPER_NOT_READY", error: "Not ready." }, retryable: false }]);
    assert.equal(refused.asked[0].phase, "failed");
    assert.equal(chatReducer(refused, { type: "ask_retried", requestId: REQUEST_ID }), refused, "a refusal is not retried with the same requestId");
  });

  it("describes a stop by how far the question got", () => {
    const beforeAccept = run(EMPTY_CHAT, [start, { type: "ask_cancelled", requestId: REQUEST_ID }]);
    assert.equal(beforeAccept.asked[0].phase, "cancelled");
    assert.match(beforeAccept.asked[0].error?.error ?? "", /before the server accepted/);
    const streaming = run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: acceptedEvent }, { type: "ask_cancelled", requestId: REQUEST_ID }]);
    assert.match(streaming.asked[0].error?.error ?? "", /reserved/);
    const waiting = run(EMPTY_CHAT, [start, { type: "ask_event", requestId: REQUEST_ID, event: acceptedEvent }, { type: "ask_stream_ended", requestId: REQUEST_ID }, { type: "ask_cancelled", requestId: REQUEST_ID }]);
    assert.equal(waiting.asked[0].error?.code, "STOPPED_WAITING");
  });

  it("allows one ask in flight and no conversation switch during it", () => {
    const active = run(EMPTY_CHAT, [start]);
    assert.equal(chatReducer(active, { type: "ask_started", requestId: "00000000-0000-4000-8000-0000000000ff", question: "Another?" }), active);
    assert.equal(chatReducer(active, { type: "new_conversation" }), active);
    const done = run(active, [{ type: "ask_event", requestId: REQUEST_ID, event: { type: "complete", message: answer } }]);
    const second = chatReducer(done, { type: "ask_started", requestId: "00000000-0000-4000-8000-0000000000ff", question: "Another?" });
    assert.equal(second.asked.length, 2);
    assert.deepEqual(chatReducer(done, { type: "new_conversation" }), EMPTY_CHAT);
  });

  it("loads a conversation, prepends older pages without duplicates and updates a stored message", () => {
    const conversation = { id: CONVERSATION_ID, title: null, paperVersionIds: [PV], createdAt: "2026-11-18T10:00:00Z", updatedAt: "2026-11-18T10:00:05Z" };
    const second = message({ id: "00000000-0000-4000-8000-000000000020", requestId: "00000000-0000-4000-8000-000000000021", ordinal: 2, status: "pending", answer: null, completedAt: null });
    let state = chatReducer(EMPTY_CHAT, { type: "conversation_loaded", detail: { conversation, messages: [second], nextBefore: 2 } });
    assert.equal(state.conversationId, CONVERSATION_ID);
    state = chatReducer(state, { type: "older_loaded", page: { messages: [message(), second], nextBefore: null } });
    assert.deepEqual(state.history.map((item) => item.ordinal), [1, 2]);
    assert.equal(state.nextBefore, null);
    const done = ResearchMessageSchema.parse({ ...second, status: "failed", error: { code: "INTERRUPTED", error: "Interrupted." }, completedAt: "2026-11-18T10:05:00Z" });
    state = chatReducer(state, { type: "history_message", message: done });
    assert.equal(state.history[1].status, "failed");
  });
});

describe("answer view", () => {
  it("labels every block type differently", () => {
    const labels = Object.values(BLOCK_LABELS);
    assert.equal(new Set(labels).size, labels.length);
    const view = answerView(answer, { paperVersionId: PV });
    assert.deepEqual(view.blocks.map((block) => block.kind), ["paper_claim", "interpretation", "background", "user_note_ref", "uncertainty"]);
    assert.equal(view.blocks[0].label, "From the paper");
    assert.match(view.blocks[2].label, /not from the paper/);
    assert.equal(view.heading, null);
  });

  it("drops rejected citations, makes verified ones jump chips and labels the rest location not found", () => {
    const view = answerView(answer, { paperVersionId: PV, evidence });
    const [claim, interpretation] = view.blocks;
    assert.equal(claim.chips.length, 2, "the rejected citation is not shown");
    const [jump, notFound] = claim.chips;
    assert.ok(jump.kind === "jump");
    assert.equal(jump.page, 4);
    assert.deepEqual(jump.anchor, anchor);
    assert.equal(jump.number, 1);
    assert.equal(jump.source, "Eq. (1), p. 4");
    assert.ok(notFound.kind === "unlocated");
    assert.equal(notFound.reason, "unlocated");
    assert.equal(notFound.source, "3 Model › 3.2 Attention, pp. 5–6");
    assert.equal(chipText(notFound), "2 · location not found");
    const [elementChip] = interpretation.chips;
    assert.ok(elementChip.kind === "unlocated");
    assert.equal(elementChip.reason, "element_only");
    assert.equal(elementChip.page, 8);
    assert.equal(elementChip.number, 3, "numbers continue across blocks");
    assert.ok(view.blocks.slice(2).every((block) => block.chips.length === 0));
    assert.ok(!view.blocks.flatMap((block) => block.chips).some((chip) => chip.quote === rejected.quote));
  });

  it("shows the downgrade and support caveats and the note-reference label", () => {
    const view = answerView(answer, { paperVersionId: PV });
    assert.equal(view.blocks[1].notes.length, 2);
    assert.match(view.blocks[1].notes[0], /Not verified against the paper/);
    assert.match(view.blocks[3].notes[0], /your own notes/);
    assert.deepEqual(view.blocks[0].notes, []);
  });

  it("does not jump to a citation of another paper version", () => {
    const [chip] = citationChips([{ ...verified, paperVersionId: OTHER_PV, anchor: { ...anchor, paperVersionId: OTHER_PV } }], { paperVersionId: PV, evidence: [], blockKey: "b", firstNumber: 1 });
    assert.ok(chip.kind === "unlocated");
    assert.equal(chip.reason, "other_paper");
  });

  it("presents insufficient evidence as the paper not addressing the question, with related passages", () => {
    const abstain = AnswerMessageSchema.parse({ id: MESSAGE_ID, outcome: "insufficient_evidence", blocks: [{ type: "uncertainty", text: "The paper does not discuss training cost." }], notAddressed: "Training cost in dollars." });
    const view = answerView(abstain, { paperVersionId: PV, evidence });
    assert.equal(view.heading, "The paper doesn't address this");
    assert.equal(view.notAddressed, "Training cost in dollars.");
    assert.deepEqual(view.relatedPassages.map((passage) => passage.text), ["Eq. (1), p. 4", "3 Model › 3.2 Attention, pp. 5–6"]);
    assert.ok(view.blocks.every((block) => block.kind !== "paper_claim"));
    assert.deepEqual(answerView(answer, { paperVersionId: PV, evidence }).relatedPassages, [], "only abstentions list related passages");
  });

  it("explains the unverified-claims warning and a partial outcome", () => {
    const view = answerView({ ...answer, outcome: "partial" }, { paperVersionId: PV, warning: "unverified_claims" });
    assert.equal(view.heading, "Partial answer");
    assert.equal(view.warning, UNVERIFIED_CLAIMS_WARNING);
  });

  it("gives chips accessible names that include the page and the quote", () => {
    const [jump, notFound] = answerView(answer, { paperVersionId: PV }).blocks[0].chips;
    assert.equal(chipText(jump), "1 · p. 4");
    assert.match(chipLabel(jump), /^Citation 1: show page 4 in the PDF\. Quote: “We suspect/);
    assert.match(chipLabel(notFound), /location in the PDF was not found/);
    assert.equal(evidenceSource(undefined), null);
    assert.equal(evidenceSource({ id: "E5", pages: [] }), null);
  });
});

function ingestion(overrides: Partial<IngestionStatus> = {}): IngestionStatus {
  return { id: JOB_ID, status: "running", step: "embed", progress: { pdfStored: true, pages: 18, chunks: 131, embedded: 64 }, paperVersionId: PV, readable: true, askable: false, error: null, ...overrides };
}

describe("ingestion view", () => {
  it("places the job on one bar across the whole pipeline, never past the end", () => {
    const at = (step: IngestionStatus["step"], progress: IngestionStatus["progress"] = {}) => ingestionProgress(ingestion({ step, progress, readable: false }));
    assert.deepEqual(at("resolve"), { fraction: 0, stageIndex: 0 });
    assert.equal(at("download_pdf").stageIndex, 1);
    assert.equal(at("build_pdf").stageIndex, 2);
    assert.equal(at("chunk").stageIndex, 3);
    assert.equal(at("publish").stageIndex, 4);
    // Every later step sits further along the bar than every earlier one.
    const steps = INGESTION_STAGES.flatMap((stage) => stage.steps).filter((step) => step !== "build_html" && step !== "align");
    const fractions = steps.map((step) => at(step).fraction);
    for (let index = 1; index < fractions.length; index += 1) assert.ok(fractions[index]! > fractions[index - 1]!, `${steps[index]} should be past ${steps[index - 1]}`);
    // Indexing fills its share as passages are embedded.
    const start = at("embed", { chunks: 100, embedded: 0 }).fraction;
    const half = at("embed", { chunks: 100, embedded: 50 }).fraction;
    const full = at("embed", { chunks: 100, embedded: 100 }).fraction;
    assert.ok(start < half && half < full && full <= at("validate").fraction + 1e-9);
    assert.ok(at("embed", { total: 10, embedded: 40 }).fraction <= 1);
    assert.deepEqual(ingestionProgress(ingestion({ askable: true })), { fraction: 1, stageIndex: INGESTION_STAGES.length });
    assert.deepEqual(ingestionProgress(ingestion({ status: "succeeded", step: "publish" })), { fraction: 1, stageIndex: INGESTION_STAGES.length });
  });

  it("eases through a step that reports no count, never reaching the next step on its own", () => {
    const embed = (progress: IngestionStatus["progress"], ms: number) => ingestionProgress(ingestion({ progress }), ms).fraction;
    const start = embed({}, 0);
    const later = embed({}, 20_000);
    const much = embed({}, 3_600_000);
    const validate = ingestionProgress(ingestion({ step: "validate", progress: {} })).fraction;
    assert.ok(start < later && later < much, "the bar keeps moving while the step runs");
    assert.ok(much < validate, "the ease alone never reaches the next step");
    assert.ok(Math.abs((much - start) / (validate - start) - MAX_EASED) < 1e-6);
    // A reported count wins once it is further along than the ease.
    assert.equal(embed({ chunks: 100, embedded: 100 }, 0), validate);
    assert.ok(embed({ chunks: 100, embedded: 5 }, 20_000) === later);
    // A queued job has not started its step, so it does not ease.
    assert.equal(ingestionProgress(ingestion({ status: "queued", progress: {} }), 60_000).fraction, start);
  });

  it("formats elapsed time for the timer", () => {
    assert.equal(formatElapsed(0), "0:00");
    assert.equal(formatElapsed(-5_000), "0:00");
    assert.equal(formatElapsed(42_900), "0:42");
    assert.equal(formatElapsed(185_000), "3:05");
    assert.equal(formatElapsed(3_723_000), "1:02:03");
  });

  it("polls every 2 s for the first 30 s, then every 5 s, and slowly after a failed poll", () => {
    assert.equal(pollDelayMs(0), FAST_POLL_MS);
    assert.equal(pollDelayMs(29_999), FAST_POLL_MS);
    assert.equal(pollDelayMs(30_000), SLOW_POLL_MS);
    assert.equal(pollDelayMs(600_000), SLOW_POLL_MS);
    assert.equal(pollDelayMs(0, true), SLOW_POLL_MS);
  });

  it("describes progress, readiness and failures", () => {
    assert.equal(ingestionStatusText(ingestion()), "Indexing passages for search: 64 of 131…");
    assert.equal(ingestionStatusText(ingestion({ status: "queued", step: "download_pdf", progress: {}, readable: false })), "Waiting: Downloading the PDF from arXiv…");
    assert.equal(ingestionStatusText(ingestion({ step: "build_pdf", progress: { pages: 18 } })), "Reading the PDF's pages: 18 pages…");
    const dead = ingestion({ status: "dead", error: { code: "NO_TEXT", error: "This paper's PDF has no selectable text." } });
    assert.equal(ingestionStatusText(dead), "This paper's PDF has no selectable text.");
    assert.equal(isJobFinished(dead), true);
    assert.equal(shouldStopPolling(dead), true);
    assert.equal(shouldStopPolling(ingestion()), false);
    assert.equal(shouldStopPolling(ingestion({ askable: true })), true);
    assert.equal(ingestionStatusText(ingestion({ askable: true })), "Ready for questions.");
    assert.equal(readinessText({ readable: true, askable: false }), "Readable; questions open when indexing finishes");
    assert.equal(readinessText({ readable: false, askable: false }), "Processing");
    assert.equal(paperStatusText({ id: PV, arxivId: "1706.03762", version: 7, title: "T", status: "unavailable", readable: false, askable: false }), "Unavailable on arXiv");
  });
});

function fakeClock(): PollClock & { sleeps: number[] } {
  let time = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => time,
    sleep: async (ms, signal) => {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      sleeps.push(ms);
      time += ms;
    },
  };
}

describe("polling loop", () => {
  it("follows the cadence until done and reports each value", async () => {
    const clock = fakeClock();
    let polls = 0;
    const values: number[] = [];
    const result = await pollUntil({ poll: async () => ++polls, isDone: (value) => value === 20, onValue: (value) => values.push(value), signal: new AbortController().signal, clock });
    assert.equal(result, 20);
    assert.equal(values.length, 20);
    // 15 fast waits cover the first 30 s, then the slow cadence.
    assert.deepEqual(clock.sleeps, [...Array(15).fill(2_000), ...Array(5).fill(5_000)]);
  });

  it("polls at once when asked, retries failures at the slow delay, and rethrows non-retryable errors", async () => {
    const clock = fakeClock();
    let calls = 0;
    const errors: unknown[] = [];
    const result = await pollUntil({
      poll: async () => {
        calls += 1;
        if (calls === 2) throw new Error("503");
        return calls;
      },
      isDone: (value) => value === 3,
      onError: (error) => errors.push(error),
      signal: new AbortController().signal,
      immediate: true,
      clock,
    });
    assert.equal(result, 3);
    assert.equal(errors.length, 1);
    assert.deepEqual(clock.sleeps, [2_000, 5_000]);
    const notFound = new ResearchRequestError(404, { code: "INGESTION_NOT_FOUND", error: "Not found." });
    await assert.rejects(pollUntil({ poll: async () => { throw notFound; }, isDone: () => false, retryOnError: (error) => !(error instanceof ResearchRequestError && error.status === 404), signal: new AbortController().signal, clock: fakeClock() }), notFound);
  });

  it("gives up after the limit and stops on abort", async () => {
    const limited = await pollUntil({ poll: async () => "pending", isDone: () => false, limitMs: 10_000, signal: new AbortController().signal, clock: fakeClock() });
    assert.equal(limited, null);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(pollUntil({ poll: async () => 1, isDone: () => false, signal: controller.signal, clock: fakeClock() }), (error: unknown) => isAbortError(error));
    const waiting = new AbortController();
    const pending = wait(60_000, waiting.signal);
    waiting.abort();
    await assert.rejects(pending, (error: unknown) => isAbortError(error));
  });
});

describe("import polling limits (T0131)", () => {
  it("pauses while the tab is hidden and polls at once when it is visible again", async () => {
    const clock = fakeClock();
    let hidden = false;
    let polls = 0;
    const events: string[] = [];
    const visibility = {
      hidden: () => hidden,
      whenVisible: async () => { events.push("waited-for-visible"); clock.sleep(60_000, new AbortController().signal); hidden = false; },
    };
    const result = await pollUntil({
      poll: async () => { polls += 1; events.push(`poll ${polls}`); if (polls === 2) hidden = true; return polls; },
      isDone: (value) => value === 4, signal: new AbortController().signal, clock, visibility, immediate: true,
    });
    assert.equal(result, 4);
    assert.deepEqual(events, ["poll 1", "poll 2", "waited-for-visible", "poll 3", "poll 4"], "no poll runs while hidden");
  });

  it("the import polls stop after 15 minutes", async () => {
    const { INGESTION_POLL_LIMIT_MS } = await import("../src/components/research/polling.ts");
    assert.equal(INGESTION_POLL_LIMIT_MS, 15 * 60_000);
    const clock = fakeClock();
    let polls = 0;
    const result = await pollUntil({ poll: async () => ++polls, isDone: () => false, limitMs: INGESTION_POLL_LIMIT_MS, signal: new AbortController().signal, clock });
    assert.equal(result, null);
    assert.ok(clock.now() >= INGESTION_POLL_LIMIT_MS && clock.now() < INGESTION_POLL_LIMIT_MS + 10_000);
    assert.ok(polls < 200, `${polls} polls in 15 minutes`);
  });
});

describe("research API client", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  function stubFetch(handler: (input: string, init?: RequestInit) => Response | Promise<Response>) {
    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init);
  }

  it("streams an ask's events and sends only requestId and question", async () => {
    let sent: unknown = null;
    stubFetch((url, init) => {
      assert.equal(url, `/api/research/conversations/${CONVERSATION_ID}/messages`);
      sent = JSON.parse(String(init?.body));
      return new Response(streamOf(ndjson(fullStream), 7), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
    });
    const events: MessageEvent[] = [];
    await postQuestion(CONVERSATION_ID, { requestId: REQUEST_ID, question: "Why?" }, new AbortController().signal, (event) => events.push(MessageEventSchema.parse(event)));
    assert.deepEqual(sent, { requestId: REQUEST_ID, question: "Why?" });
    assert.equal(events.length, fullStream.length);
  });

  it("turns refusals into ResearchRequestError with the server's code and message, and a lost connection into status 0", async () => {
    stubFetch(() => Response.json({ code: "PAPER_NOT_READY", error: "This paper isn't ready for questions yet." }, { status: 409 }));
    await assert.rejects(postQuestion(CONVERSATION_ID, { requestId: REQUEST_ID, question: "Why?" }, new AbortController().signal, () => {}), (error: unknown) => {
      assert.ok(error instanceof ResearchRequestError);
      assert.equal(error.status, 409);
      assert.equal(error.code, "PAPER_NOT_READY");
      return true;
    });
    stubFetch(() => { throw new TypeError("Failed to fetch"); });
    await assert.rejects(fetchPaper(PV), (error: unknown) => error instanceof ResearchRequestError && error.status === 0 && error.code === "NETWORK_ERROR");
    stubFetch(() => new Response("<html>oops</html>", { status: 502 }));
    await assert.rejects(fetchPaper(PV), (error: unknown) => error instanceof ResearchRequestError && error.status === 502 && error.code === "UNEXPECTED_RESPONSE");
  });

  it("rejects a success body that does not match the contract", async () => {
    stubFetch(() => Response.json({ paperVersion: { id: PV } }));
    await assert.rejects(fetchPaper(PV), (error: unknown) => error instanceof ResearchRequestError && error.code === "UNEXPECTED_RESPONSE");
  });

  it("passes an abort through as an AbortError", async () => {
    stubFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const controller = new AbortController();
    const pending = postQuestion(CONVERSATION_ID, { requestId: REQUEST_ID, question: "Why?" }, controller.signal, () => {});
    controller.abort();
    await assert.rejects(pending, (error: unknown) => isAbortError(error));
  });
});
