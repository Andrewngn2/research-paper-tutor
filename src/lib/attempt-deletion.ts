import type { Db } from "./db";

/** Deletion is always filtered by the verified account ID. */
export async function deleteOwnedAttempts(db: Db, ownerUserId: string, attemptId?: string): Promise<number> {
  const { data, error } = attemptId
    ? await db.execute("delete from public.question_attempts where owner_user_id = $1 and id = $2", [ownerUserId, attemptId])
    : await db.execute("delete from public.question_attempts where owner_user_id = $1", [ownerUserId]);
  if (error) throw error;
  return data.count;
}
