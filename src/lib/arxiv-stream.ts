import { z } from "zod";
import { PaperWorkspaceSchema } from "./paper-workspaces.ts";

export const ArxivProgressSchema = z.enum(["metadata", "html", "latex", "pdf", "saving"]);
export type ArxivProgress = z.infer<typeof ArxivProgressSchema>;
const EventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), stage: ArxivProgressSchema }),
  z.object({ type: z.literal("error"), error: z.string() }),
  z.object({ type: z.literal("complete"), paper: PaperWorkspaceSchema, duplicate: z.boolean() }),
]);

export async function readArxivStream(response: Response, onProgress: (stage: ArxivProgress) => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The arXiv response was empty.");
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      if (pending.length > 8_000_000) throw new Error("The paper response is too large.");
      let newline;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        if (!line.trim()) continue;
        const event = EventSchema.parse(JSON.parse(line));
        if (event.type === "error") throw new Error(event.error);
        if (event.type === "complete") return { paper: event.paper, duplicate: event.duplicate };
        onProgress(event.stage);
      }
      if (done) throw new Error("The arXiv import was interrupted. Try again; a completed import will reuse saved work.");
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
