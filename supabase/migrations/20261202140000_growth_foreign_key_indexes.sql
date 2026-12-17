-- T0132: covering indexes for the foreign keys on tables that grow with use, as the Supabase performance advisor lists
-- them (unindexed_foreign_keys). Each index starts with the constraint's columns in its order, so the parent's deletes and
-- the lookups that filter by them use an index. Today's tables are small; these keep them fast as they grow.

-- ingestion_jobs_version_fkey (paper_version_id, paper_id): also serves the active-job lookup by paper version.
create index if not exists ingestion_jobs_version_idx on public.ingestion_jobs (paper_version_id, paper_id);

-- messages_conversation_fkey (conversation_id, user_id) ON DELETE CASCADE: a conversation's deletion removes its messages.
create index if not exists messages_conversation_user_idx on public.messages (conversation_id, user_id);

-- library_items_paper_id_fkey (paper_id).
create index if not exists library_items_paper_idx on public.library_items (paper_id);

-- message_citations_paper_version_id_fkey (paper_version_id).
create index if not exists message_citations_paper_version_idx on public.message_citations (paper_version_id);
