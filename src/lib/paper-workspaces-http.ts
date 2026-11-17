export class WorkspaceError extends Error {
  // Explicit fields rather than parameter properties, so Node's type-stripping test runner can load this file.
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "WorkspaceError";
    this.code = code;
    this.status = status;
  }
}

/** Count actual streamed bytes; Content-Length alone is not a size boundary. */
export async function readWorkspaceJson(request: Request, maxBytes: number): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new WorkspaceError("WORKSPACE_TOO_LARGE", "This saved work is too large. Choose a smaller paper or section.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new WorkspaceError("INVALID_WORKSPACE", "The request is empty.", 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new WorkspaceError("WORKSPACE_TOO_LARGE", "This saved work is too large. Choose a smaller paper or section.", 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error: unknown) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError("INVALID_WORKSPACE", "The saved-work request could not be read.", 400);
  } finally {
    reader.releaseLock();
  }
}

export function workspaceErrorResponse(error: unknown): Response {
  const known = error instanceof WorkspaceError;
  return Response.json(
    known ? { code: error.code, error: error.message } : { code: "WORKSPACE_UNAVAILABLE", error: "Saved work is temporarily unavailable. Keep this tab open and retry saving." },
    { status: known ? error.status : 503, headers: { "Cache-Control": "private, no-store" } },
  );
}

export function workspaceJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}
