-- T0042 verification SQL (read-only). Run as the database owner after applying
-- 20261117120000_research_paper_tables.sql. Each query names its expected result.

-- 1. RLS is enabled on every new table. Expect 4 rows, all rls = true.
select c.relname, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('papers', 'paper_versions', 'source_files', 'library_items')
order by c.relname;

-- 2. Browser roles hold no table privilege, directly or through PUBLIC. Expect 0 rows.
select t.relname, r.rolname, p.privilege
from (values ('papers'), ('paper_versions'), ('source_files'), ('library_items')) as t(relname)
cross join (values ('anon'), ('authenticated')) as r(rolname)
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(privilege)
where has_table_privilege(r.rolname, 'public.' || t.relname, p.privilege);

-- 3. service_role holds select/insert/update/delete on every new table. Expect 16 rows, all granted = true.
select t.relname, p.privilege, has_table_privilege('service_role', 'public.' || t.relname, p.privilege) as granted
from (values ('papers'), ('paper_versions'), ('source_files'), ('library_items')) as t(relname)
cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(privilege)
order by 1, 2;

-- 4. No row policies exist on the new tables (access is server-role only). Expect 0 rows.
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename in ('papers', 'paper_versions', 'source_files', 'library_items');

-- 5. Functions: security invoker, empty search_path, executable by service_role only. Expect 5 rows with
--    security_definer = false, config = {search_path=""}, anon = false, authenticated = false, service_role = true.
select p.proname, p.prosecdef as security_definer, p.proconfig as config,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_or_create_paper', 'get_or_create_paper_version', 'add_library_item', 'list_library', 'authorize_paper_scope')
order by p.proname;

-- 6. Keys and foreign keys. Expect the unique keys papers_arxiv_id_key, paper_versions_paper_version_key,
--    paper_versions_id_paper_key, source_files_version_kind_key; primary key library_items_pkey (user_id,
--    paper_version_id); and the foreign keys listed in docs/verification/T0042.md.
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.papers'::regclass, 'public.paper_versions'::regclass, 'public.source_files'::regclass, 'public.library_items'::regclass)
  and contype in ('p', 'u', 'f')
order by 1, 2;

-- 7. The bucket is private, 50 MB, PDF/HTML only. Expect 1 row: public = false, 52428800, {application/pdf,text/html}.
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'paper-sources';

-- 8. The storage policy is restrictive for anon and authenticated. Expect 1 row: permissive = RESTRICTIVE,
--    roles = {anon,authenticated}, cmd = ALL, qual and with_check = (bucket_id <> 'paper-sources'::text).
select policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'paper_sources_server_access_only';
