import { z } from "zod";
import { requireApiUser } from "../../../lib/required-auth";
import { readWorkspaceJson, workspaceErrorResponse } from "../../../lib/paper-workspaces-http";
import { createPaperWorkspace } from "../../../lib/paper-workspaces-store";
import { ArxivError, createArxivIngestor } from "../../../lib/arxiv-ingestion";
import { withArxivRequestLease } from "../../../lib/arxiv-request-gate";
import { parseArxivUrl } from "../../../lib/arxiv-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;
const ingest = createArxivIngestor({ gate: withArxivRequestLease });

export async function POST(request: Request) {
  const identity = await requireApiUser();
  if ("response" in identity) return identity.response;
  let url: string;
  try {
    url = z.object({ url: z.string().max(500) }).strict().parse(await readWorkspaceJson(request, 2048)).url;
    parseArxivUrl(url);
  } catch { return Response.json({ error: "Enter a valid arXiv abstract, PDF, or HTML URL." }, { status: 400 }); }
  const cancel = new AbortController();
  const timeout = AbortSignal.timeout(150_000);
  const signal = AbortSignal.any([request.signal, cancel.signal, timeout]);
  // A timeout still reports an error; only a departed client receives nothing further.
  const clientGone = () => request.signal.aborted || cancel.signal.aborted;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: unknown) => { if (!clientGone()) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`)); };
      try {
        const imported = await ingest(url, signal, (stage) => send({ type: "progress", stage }));
        signal.throwIfAborted();
        send({ type: "progress", stage: "saving" });
        const saved = await createPaperWorkspace(identity.userId, { filename: `${imported.metadata.title.slice(0, 190)} — ${imported.metadata.arxivId}${imported.metadata.version}`, text: imported.text }, imported);
        send({ type: "complete", ...saved });
      } catch (error) {
        if (!clientGone()) {
          const message = timeout.aborted ? "The arXiv import took too long and was stopped. Try again later or upload the PDF." : error instanceof ArxivError ? error.message : (await workspaceErrorResponse(error).json()).error;
          send({ type: "error", error: message });
        }
      } finally { if (!cancel.signal.aborted) controller.close(); }
    },
    cancel() { cancel.abort(); },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "private, no-store", "X-Accel-Buffering": "no" } });
}
