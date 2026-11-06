import "server-only";
import { z } from "zod";
import { createSupabaseAdminClient } from "./supabase-admin";
import { WorkspaceError } from "./paper-workspaces-http";
import {
  ContentFlagSchema, FlagListQuerySchema, FlagTargetSchema, SaveFlagRequestSchema,
  generationItemCount, generationKindFor, type ContentFlag, type FlagTarget,
} from "./content-flags";

const FLAG_COLUMNS = "paper_id,section_id,item_kind,source_id,item_index,reason,note,updated_at";
/** Far above what one section can show; keeps the read bounded. */
const MAX_FLAGS_PER_SECTION = 500;
const flagRow = z.object({
  paper_id: z.string(), section_id: z.string(), item_kind: z.string(), source_id: z.string(), item_index: z.number(),
  reason: z.string(), note: z.string().nullable(), updated_at: z.string(),
});
const generationRow = z.object({ paper_id: z.string(), section_id: z.string(), kind: z.string(), status: z.string(), content: z.unknown() });
const attemptRow = z.object({ paper_id: z.string(), section_id: z.string() });

function flagFromRow(value: unknown): ContentFlag {
  const row = flagRow.parse(value);
  return ContentFlagSchema.parse({
    paperId: row.paper_id, sectionId: row.section_id, itemKind: row.item_kind, sourceId: row.source_id, itemIndex: row.item_index,
    reason: row.reason, note: row.note, updatedAt: row.updated_at,
  });
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new WorkspaceError("INVALID_FLAG", result.error.issues[0]?.message ?? "This flag could not be read.", 400);
  return result.data;
}

function itemNotFound(): WorkspaceError {
  return new WorkspaceError("FLAG_ITEM_NOT_FOUND", "This item could not be found. Reload the paper and try again.", 404);
}

/** The flagged item must be the account's own: its generation version, saved attempt, or saved paper. */
async function assertOwnedItem(userId: string, target: FlagTarget): Promise<void> {
  const client = createSupabaseAdminClient();
  const generationKind = generationKindFor(target.itemKind);
  if (generationKind) {
    const { data, error } = await client.from("paper_generation_versions").select("paper_id,section_id,kind,status,content")
      .eq("user_id", userId).eq("id", target.sourceId).maybeSingle();
    if (error) throw error;
    if (!data) throw itemNotFound();
    const row = generationRow.parse(data);
    if (row.paper_id !== target.paperId || row.section_id !== target.sectionId || row.kind !== generationKind || row.status !== "ready"
      || target.itemIndex >= generationItemCount(target.itemKind, row.content)) throw itemNotFound();
    return;
  }
  if (target.itemKind === "grading_feedback") {
    const { data, error } = await client.from("question_attempts").select("paper_id,section_id")
      .eq("owner_user_id", userId).eq("id", target.sourceId).maybeSingle();
    if (error) throw error;
    if (!data) throw itemNotFound();
    const row = attemptRow.parse(data);
    if (row.paper_id !== target.paperId || row.section_id !== target.sectionId) throw itemNotFound();
    return;
  }
  // Reader answers live in the saved paper's progress, which may still be saving; the paper itself must be owned.
  const { data, error } = await client.from("paper_workspaces").select("id").eq("user_id", userId).eq("id", target.paperId).maybeSingle();
  if (error) throw error;
  if (!data) throw itemNotFound();
}

export async function listFlags(userId: string, input: unknown): Promise<ContentFlag[]> {
  const { paperId, sectionId } = parse(FlagListQuerySchema, input);
  const { data, error } = await createSupabaseAdminClient().from("content_flags").select(FLAG_COLUMNS)
    .eq("user_id", userId).eq("paper_id", paperId).eq("section_id", sectionId).limit(MAX_FLAGS_PER_SECTION);
  if (error) throw error;
  return (data ?? []).map(flagFromRow);
}

/** Creates the user's flag on an item, or replaces its reason and note when one exists. */
export async function saveFlag(userId: string, input: unknown): Promise<ContentFlag> {
  const flag = parse(SaveFlagRequestSchema, input);
  await assertOwnedItem(userId, flag);
  const { data, error } = await createSupabaseAdminClient().from("content_flags").upsert({
    user_id: userId, paper_id: flag.paperId, section_id: flag.sectionId, item_kind: flag.itemKind, source_id: flag.sourceId,
    item_index: flag.itemIndex, reason: flag.reason, note: flag.note, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,item_kind,source_id,item_index" }).select(FLAG_COLUMNS).single();
  // The paper can be deleted between the ownership check and the write.
  if (error?.code === "23503") throw itemNotFound();
  if (error) throw error;
  return flagFromRow(data);
}

export async function deleteFlag(userId: string, input: unknown): Promise<void> {
  const target = parse(FlagTargetSchema, input);
  const { error } = await createSupabaseAdminClient().from("content_flags").delete()
    .eq("user_id", userId).eq("item_kind", target.itemKind).eq("source_id", target.sourceId).eq("item_index", target.itemIndex);
  if (error) throw error;
}

/** Known flag errors pass through; anything else (including a missing migration) is a sanitized 503. */
export function flagErrorResponse(error: unknown): Response {
  if (error instanceof WorkspaceError) return Response.json({ code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "private, no-store" } });
  return Response.json({ code: "FLAGS_UNAVAILABLE", error: "Flags are temporarily unavailable. Your learning work is unaffected." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
}
