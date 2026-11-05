import assert from "node:assert/strict";
import { test } from "node:test";
import { readArxivStream } from "../src/lib/arxiv-stream.ts";
import { emptyWorkspaceProgress } from "../src/lib/paper-workspaces.ts";

const paper = {
  id: "a".repeat(64), filename: "A paper", hasPdf: false,
  createdAt: "2026-11-04T12:00:00Z", updatedAt: "2026-11-04T12:00:00Z", revision: 0,
  text: "Paper text", sections: [{ id: "section-1", title: "Introduction", order: 1, content: "Paper text" }], progress: emptyWorkspaceProgress(),
};
test("stream reader handles fragmented UTF-8 and only reports actual server stages", async () => {
  const wire = new TextEncoder().encode(`${JSON.stringify({ type: "progress", stage: "metadata" })}\n${JSON.stringify({ type: "progress", stage: "html" })}\n${JSON.stringify({ type: "complete", paper: { ...paper, filename: "Café paper" }, duplicate: false })}\n`);
  const response = new Response(new ReadableStream({ start(controller) { for (const byte of wire) controller.enqueue(new Uint8Array([byte])); controller.close(); } }));
  const stages: string[] = [];
  const saved = await readArxivStream(response, (stage) => stages.push(stage));
  assert.deepEqual(stages, ["metadata", "html"]); assert.equal(saved.paper.filename, "Café paper");
});
test("stream reader surfaces server errors and rejects interrupted or invalid completion", async () => {
  await assert.rejects(readArxivStream(new Response('{"type":"error","error":"Try later"}\n'), () => {}), /Try later/);
  await assert.rejects(readArxivStream(new Response('{"type":"progress","stage":"metadata"}\n'), () => {}), /interrupted/);
  await assert.rejects(readArxivStream(new Response('{"type":"complete","paper":{},"duplicate":false}\n'), () => {}));
});
