-- T0042 down script: removes everything 20261117120000_research_paper_tables.sql creates, in dependency order.
-- Run only on a disposable database unless the owner approves a production rollback. It deletes all shared paper
-- rows and every account's research library, so a production rollback normally means flag off and keep the data
-- (plan §9.6).

drop policy if exists paper_sources_server_access_only on storage.objects;

-- Hosted Supabase may block direct deletes from storage tables; there, empty and delete the bucket through the
-- Storage API or dashboard instead. The bucket row is removed here only when it holds no objects.
delete from storage.buckets b
where b.id = 'paper-sources'
  and not exists (select 1 from storage.objects o where o.bucket_id = 'paper-sources');

drop function if exists public.authorize_paper_scope(uuid, uuid[]);
drop function if exists public.list_library(uuid, integer, timestamptz, uuid);
drop function if exists public.add_library_item(uuid, uuid);
drop function if exists public.get_or_create_paper_version(text, integer, text, jsonb, text, text[], text, timestamptz, jsonb);
drop function if exists public.get_or_create_paper(text);

drop table if exists public.library_items;
drop table if exists public.source_files;
drop table if exists public.paper_versions;
drop table if exists public.papers;
