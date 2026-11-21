-- T0048 verification SQL (read-only). Run as the database owner after applying 20261118140000_embeddings_index.sql.
-- Each query names its expected result.

-- 1. The vector extension is installed in the extensions schema. Expect 1 row: vector, extensions, 0.8.2 on Supabase
--    (locally: the stub, also reported as 0.8.2; see docs/verification/T0048.md).
select e.extname, n.nspname as schema, e.extversion from pg_extension e join pg_namespace n on n.oid = e.extnamespace
where e.extname = 'vector';

-- 2. RLS is enabled on the three new tables. Expect 3 rows, all rls = true.
select c.relname, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('embedding_spaces', 'index_versions', 'chunk_embeddings')
order by c.relname;

-- 3. Browser roles hold no table privilege, directly or through PUBLIC. Expect 0 rows.
select t.relname, r.rolname, p.privilege
from (values ('embedding_spaces'), ('index_versions'), ('chunk_embeddings')) as t(relname)
cross join (values ('anon'), ('authenticated')) as r(rolname)
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(privilege)
where has_table_privilege(r.rolname, 'public.' || t.relname, p.privilege);

-- 4. service_role holds select/insert/update/delete on the three tables. Expect 12 rows, all granted = true.
select t.relname, p.privilege, has_table_privilege('service_role', 'public.' || t.relname, p.privilege) as granted
from (values ('embedding_spaces'), ('index_versions'), ('chunk_embeddings')) as t(relname)
cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(privilege)
order by 1, 2;

-- 5. No row policies exist on the new tables. Expect 0 rows.
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename in ('embedding_spaces', 'index_versions', 'chunk_embeddings');

-- 6. The ten functions (nine new, fail_ingestion_step replaced): security invoker, empty search_path; none executable
--    by anon or authenticated. Expect 10 rows, all security_definer = false, config = {search_path=""}, anon = false,
--    authenticated = false, service_role = true (the two trigger functions through Supabase's default privileges);
--    volatility s for index_version_problems and list_missing_chunk_embeddings, v otherwise.
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer, p.proconfig as config,
  p.provolatile as volatility,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('index_version_problems', 'index_versions_guard', 'chunk_embeddings_guard',
  'ensure_index_version', 'list_missing_chunk_embeddings', 'insert_chunk_embeddings', 'validate_index_version',
  'publish_index_version', 'reserve_embedding_usage', 'fail_ingestion_step')
order by p.proname;

-- 7. Keys, checks and foreign keys. Expect:
--    embedding_spaces: pkey (id), checks on id, provider, model, dimensions (= 768), doc_task, query_task, status;
--    index_versions: pkey (id), index_versions_key unique (chunk_set_id, embedding_space_id), index_versions_pointer_key
--      unique (id, build_id, paper_version_id), index_versions_chunk_set_fkey (chunk_set_id, build_id) → chunk_sets(id,
--      build_id), index_versions_build_fkey (build_id, paper_version_id) → document_builds(id, paper_version_id),
--      embedding_space_id → embedding_spaces (no cascades), index_versions_published, index_versions_retired, checks on
--      status and embedded_count;
--    chunk_embeddings: pkey (chunk_id, embedding_space_id), chunk_id → chunks on delete cascade, embedding_space_id →
--      embedding_spaces;
--    chunk_sets: the added chunk_sets_id_build_key unique (id, build_id);
--    paper_versions: paper_versions_active_index_fkey (active_index_version_id, active_build_id, id) →
--      index_versions(id, build_id, paper_version_id), paper_versions_active_pair, and T0046's active_build_fkey;
--    ai_usage_windows: ai_usage_windows_window_kind_check with the six kinds.
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where (conrelid in ('public.embedding_spaces'::regclass, 'public.index_versions'::regclass, 'public.chunk_embeddings'::regclass)
    and contype in ('p', 'u', 'f', 'c'))
  or conname in ('chunk_sets_id_build_key', 'paper_versions_active_index_fkey', 'paper_versions_active_pair',
    'paper_versions_active_build_fkey', 'ai_usage_windows_window_kind_check')
order by 1, 2;

-- 8. The embedding column. Expect 1 row: embedding, extensions.vector(768), not null.
select a.attname, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull
from pg_attribute a where a.attrelid = 'public.chunk_embeddings'::regclass and a.attname = 'embedding';

-- 9. Indexes: only the key indexes (no ANN index, plan §6.4). Expect embedding_spaces_pkey, index_versions_pkey,
--    index_versions_key, index_versions_pointer_key, chunk_embeddings_pkey.
select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('embedding_spaces', 'index_versions', 'chunk_embeddings')
order by 1, 2;

-- 10. Triggers. Expect index_versions_guard (before insert or update) and chunk_embeddings_guard (before insert,
--     update or delete), both row-level.
select tgrelid::regclass as table_name, tgname, pg_get_triggerdef(oid) as definition
from pg_trigger where tgrelid in ('public.index_versions'::regclass, 'public.chunk_embeddings'::regclass) and not tgisinternal
order by 1, 2;

-- 11. The seeded space. Expect 1 row: gemini-embedding-2@768, gemini, gemini-embedding-2, 768, the two prefixes,
--     normalized = true, active.
select id, provider, model, dimensions, doc_task, query_task, normalized, status from public.embedding_spaces;
