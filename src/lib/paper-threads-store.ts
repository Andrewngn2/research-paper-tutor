import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { WorkspaceError } from "./paper-workspaces-http.ts";
import { PaperIdSchema, SavedPaperSectionSchema, WorkspaceProgressSchema } from "./paper-workspaces.ts";
import { chatLabel, lessonQuestionThreads, PaperThreadsSchema, type PaperThreads, type ResearchChatThread } from "./paper-threads.ts";
import { isResearchWorkspaceEnabled } from "./research/workspace-flag.ts";

/** Chats listed for one paper; chats with no message are dropped afterwards, so fewer can remain. */
const CHAT_FETCH_LIMIT = 20;

const workspaceRow = z.object({
  sections: z.array(SavedPaperSectionSchema),
  progress: WorkspaceProgressSchema,
  paper_metadata: z.object({ arxivId: z.string().optional(), version: z.string().regex(/^v[1-9]\d*$/).optional() }).passthrough().nullish(),
});
const idRows = z.array(z.object({ id: z.string() }));
const libraryRows = z.array(z.object({ paper_version_id: z.string() }));
const conversationRows = z.array(z.object({ id: z.string(), title: z.string().nullable(), updated_at: z.string() }));
const messageRows = z.array(z.object({ conversation_id: z.string(), question: z.string() }));

const notFound = () => new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);

/** The paper's version id when the caller has it in their library, else null. */
async function libraryVersionId(client: SupabaseClient, userId: string, arxivId: string, version: number): Promise<string | null> {
  const versions = await client.from("paper_versions").select("id,papers!inner(arxiv_id)").eq("papers.arxiv_id", arxivId).eq("version", version).limit(1);
  if (versions.error) throw versions.error;
  const versionId = idRows.parse(versions.data)[0]?.id;
  if (!versionId) return null;
  const library = await client.from("library_items").select("paper_version_id").eq("user_id", userId).eq("paper_version_id", versionId).limit(1);
  if (library.error) throw library.error;
  return libraryRows.parse(library.data).length > 0 ? versionId : null;
}

async function researchChats(client: SupabaseClient, userId: string, versionId: string): Promise<ResearchChatThread[]> {
  const listed = await client.from("conversations").select("id,title,updated_at,conversation_papers!inner(paper_version_id)")
    .eq("user_id", userId).eq("conversation_papers.paper_version_id", versionId)
    .order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(CHAT_FETCH_LIMIT);
  if (listed.error) throw listed.error;
  const conversations = conversationRows.parse(listed.data);
  if (conversations.length === 0) return [];
  // Ordinals start at 1 within a conversation, so ordinal 1 is its first question.
  const first = await client.from("messages").select("conversation_id,question").eq("user_id", userId).eq("ordinal", 1)
    .in("conversation_id", conversations.map(({ id }) => id));
  if (first.error) throw first.error;
  const questions = new Map(messageRows.parse(first.data).map((row) => [row.conversation_id, row.question]));
  return conversations.flatMap((conversation) => {
    const question = questions.get(conversation.id);
    return question === undefined ? [] : [{ conversationId: conversation.id, label: chatLabel(conversation.title, question), updatedAt: conversation.updated_at }];
  });
}

/** The caller's lesson questions for one saved paper, plus its research chats when the workspace is on and the paper is in their library. */
export async function loadPaperThreads(
  client: SupabaseClient, userId: string, paperId: string, env: Readonly<Record<string, string | undefined>>,
): Promise<PaperThreads> {
  if (!PaperIdSchema.safeParse(paperId).success) throw notFound();
  const { data, error } = await client.from("paper_workspaces").select("sections,progress,paper_metadata").eq("user_id", userId).eq("id", paperId).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  const row = workspaceRow.parse(data);
  const lessonQuestions = lessonQuestionThreads(row.sections, row.progress);
  const arxivId = row.paper_metadata?.arxivId;
  const version = row.paper_metadata?.version;
  if (!isResearchWorkspaceEnabled(env) || !arxivId || !version) return PaperThreadsSchema.parse({ lessonQuestions, research: null });
  const versionId = await libraryVersionId(client, userId, arxivId, Number(version.slice(1)));
  if (!versionId) return PaperThreadsSchema.parse({ lessonQuestions, research: null });
  return PaperThreadsSchema.parse({ lessonQuestions, research: { paperVersionId: versionId, chats: await researchChats(client, userId, versionId) } });
}
