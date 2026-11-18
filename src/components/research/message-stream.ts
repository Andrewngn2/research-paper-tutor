/**
 * The ask route's NDJSON stream, read in the browser (plan §8.7, T0051): one JSON event per line, each validated
 * with `MessageEventSchema` before the UI sees it. UTF-8 can split across chunks, and the last line may lack its
 * newline.
 */
import { MessageEventSchema, type MessageEvent } from "../../lib/research/contracts.ts";

/** A complete answer is at most 12 blocks of 1,200 characters plus citations and anchors; this is far above that. */
export const MAX_STREAM_LINE_CHARS = 2_000_000;

/** The stream broke the protocol: a line that is not JSON, not a known event, or too long. */
export class MessageStreamFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageStreamFormatError";
  }
}

function parseLine(line: string): MessageEvent {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new MessageStreamFormatError("The answer stream sent a line that is not JSON.");
  }
  const parsed = MessageEventSchema.safeParse(value);
  if (!parsed.success) throw new MessageStreamFormatError("The answer stream sent an event this page does not understand.");
  return parsed.data;
}

/**
 * Calls `onEvent` for each event in order and resolves when the stream ends. It reads to the end rather than
 * stopping at `complete`, so the server never sees an early cancel. Rejects with {@link MessageStreamFormatError} on
 * a protocol error, or with the reader's own error (for example an `AbortError` after the caller aborts the fetch).
 */
export async function readMessageEvents(body: ReadableStream<Uint8Array>, onEvent: (event: MessageEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        if (line.trim()) onEvent(parseLine(line));
      }
      if (pending.length > MAX_STREAM_LINE_CHARS) throw new MessageStreamFormatError("The answer stream sent a line that is too long.");
      if (done) break;
    }
    if (pending.trim()) onEvent(parseLine(pending));
  } finally {
    reader.releaseLock();
  }
}
