import type { SupabaseClient } from "@supabase/supabase-js";

/** The privileged client must always filter deletion by the verified account ID. */
export async function deleteOwnedAttempts(client: SupabaseClient, ownerUserId: string, attemptId?: string): Promise<number> {
  let query = client.from("question_attempts").delete({ count: "exact" }).eq("owner_user_id", ownerUserId);
  if (attemptId) query = query.eq("id", attemptId);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}
