import { z } from "zod";
import type { Db } from "./db.ts";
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
const conversationRows = z.array(z.object({ id: z.string(), title: z.string().nullable(), updated_at: z.string() }));
const messageRows = z.array(z.object({ conversation_id: z.string(), question: z.string() }));

const notFound = () => new WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404);

/** The paper's version id when the caller has it in their library, else null. */
async function libraryVersionId(db: Db, userId: string, arxivId: string, version: number): Promise<string | null> {
  const { data, error } = await db.rows(
    `select pv.id from public.paper_versions pv
       join public.papers p on p.id = pv.paper_id
       join public.library_items li on li.paper_version_id = pv.id and li.user_id = $1
     where p.arxiv_id = $2 and pv.version = $3
     limit 1`,
    [userId, arxivId, version],
  );
  if (error) throw error;
  return idRows.parse(data)[0]?.id ?? null;
}

async function researchChats(db: Db, userId: string, versionId: string): Promise<ResearchChatThread[]> {
  const listed = await db.rows(
    `select c.id, c.title, c.updated_at from public.conversations c
     where c.user_id = $1
       and exists (select 1 from public.conversation_papers cp where cp.conversation_id = c.id and cp.paper_version_id = $2)
     order by c.updated_at desc, c.id desc
     limit $3`,
    [userId, versionId, CHAT_FETCH_LIMIT],
  );
  if (listed.error) throw listed.error;
  const conversations = conversationRows.parse(listed.data);
  if (conversations.length === 0) return [];
  // Ordinals start at 1 within a conversation, so ordinal 1 is its first question.
  const first = await db.rows(
    "select conversation_id, question from public.messages where user_id = $1 and ordinal = 1 and conversation_id = any ($2::uuid[])",
    [userId, conversations.map(({ id }) => id)],
  );
  if (first.error) throw first.error;
  const questions = new Map(messageRows.parse(first.data).map((row) => [row.conversation_id, row.question]));
  return conversations.flatMap((conversation) => {
    const question = questions.get(conversation.id);
    return question === undefined ? [] : [{ conversationId: conversation.id, label: chatLabel(conversation.title, question), updatedAt: conversation.updated_at }];
  });
}

/** The caller's lesson questions for one saved paper, plus its research chats when the workspace is on and the paper is in their library. */
export async function loadPaperThreads(
  db: Db, userId: string, paperId: string, env: Readonly<Record<string, string | undefined>>,
): Promise<PaperThreads> {
  if (!PaperIdSchema.safeParse(paperId).success) throw notFound();
  const { data, error } = await db.rows("select sections, progress, paper_metadata from public.paper_workspaces where user_id = $1 and id = $2", [userId, paperId]);
  if (error) throw error;
  if (!data[0]) throw notFound();
  const row = workspaceRow.parse(data[0]);
  const lessonQuestions = lessonQuestionThreads(row.sections, row.progress);
  const arxivId = row.paper_metadata?.arxivId;
  const version = row.paper_metadata?.version;
  if (!isResearchWorkspaceEnabled(env) || !arxivId || !version) return PaperThreadsSchema.parse({ lessonQuestions, research: null });
  const versionId = await libraryVersionId(db, userId, arxivId, Number(version.slice(1)));
  if (!versionId) return PaperThreadsSchema.parse({ lessonQuestions, research: null });
  return PaperThreadsSchema.parse({ lessonQuestions, research: { paperVersionId: versionId, chats: await researchChats(db, userId, versionId) } });
}
