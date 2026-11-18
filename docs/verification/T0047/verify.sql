-- T0047 verification SQL (read-only). Run as the database owner after applying 20261118130000_chunk_sets.sql.
-- Each query names its expected result.

-- 1. RLS is enabled on the three new tables. Expect 3 rows, all rls = true.
select c.relname, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('chunk_sets', 'chunks', 'chunk_elements')
order by c.relname;

-- 2. Browser roles hold no table privilege, directly or through PUBLIC. Expect 0 rows.
select t.relname, r.rolname, p.privilege
from (values ('chunk_sets'), ('chunks'), ('chunk_elements')) as t(relname)
cross join (values ('anon'), ('authenticated')) as r(rolname)
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(privilege)
where has_table_privilege(r.rolname, 'public.' || t.relname, p.privilege);

-- 3. service_role holds select/insert/update/delete on the three tables. Expect 12 rows, all granted = true.
select t.relname, p.privilege, has_table_privilege('service_role', 'public.' || t.relname, p.privilege) as granted
from (values ('chunk_sets'), ('chunks'), ('chunk_elements')) as t(relname)
cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(privilege)
order by 1, 2;

-- 4. No row policies exist on the new tables (access is server-role only). Expect 0 rows.
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename in ('chunk_sets', 'chunks', 'chunk_elements');

-- 5. The six functions: security invoker, empty search_path; none executable by anon or authenticated. Expect 6
--    rows, all security_definer = false, config = {search_path=""}, anon = false, authenticated = false,
--    service_role = true (the two trigger functions through Supabase's default privileges; a trigger function cannot
--    be called directly); volatility i for utf16_length and utf16_slice, s for chunk_set_provenance_problems, v else.
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer, p.proconfig as config,
  p.provolatile as volatility,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('utf16_length', 'utf16_slice', 'chunk_set_provenance_problems', 'chunk_sets_guard',
  'chunk_rows_guard', 'insert_chunk_set')
order by p.proname;

-- 6. Keys, checks and foreign keys. Expect:
--    chunk_sets: pkey (id), chunk_sets_key unique (build_id, chunker_version), build_id → document_builds(id) (no
--      cascade), checks on chunker_version, status, chunk_count, stats;
--    chunks: pkey (id), chunks_set_level_ordinal_key unique (chunk_set_id, level, ordinal), chunk_set_id → chunk_sets
--      on delete cascade, parent_chunk_id → chunks on delete cascade, chunks_parent_shape, checks on ordinal, level,
--      kind, section_path, context_header, text, token_estimate;
--    chunk_elements: pkey (chunk_id, char_start), chunk_id → chunks on delete cascade, chunk_elements_element_fkey
--      (build_id, element_id) → document_elements(build_id, id) (no cascade), chunk_elements_ranges, checks on
--      char_start and element_start.
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.chunk_sets'::regclass, 'public.chunks'::regclass, 'public.chunk_elements'::regclass)
  and contype in ('p', 'u', 'f', 'c')
order by 1, 2;

-- 7. Indexes. Expect chunks_fts_idx (gin fts), chunks_fts_simple_idx (gin fts_simple), chunks_parent_idx
--    (parent_chunk_id) where parent_chunk_id is not null, chunk_elements_element_idx (build_id, element_id), plus the
--    key indexes (chunk_sets_pkey, chunk_sets_key, chunks_pkey, chunks_set_level_ordinal_key, chunk_elements_pkey).
select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('chunk_sets', 'chunks', 'chunk_elements')
order by 1, 2;

-- 8. The generated FTS columns. Expect 2 rows: fts and fts_simple, attgenerated = 's' (stored), with the expressions
--    of the migration (english with the header at weight C and the text at weight A; simple over the text; both with
--    line-end hyphenation joined).
select a.attname, a.attgenerated, pg_get_expr(d.adbin, d.adrelid) as expression
from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
where a.attrelid = 'public.chunks'::regclass and a.attgenerated <> ''
order by a.attname;

-- 9. Triggers. Expect chunk_sets_guard (before insert or update on chunk_sets), chunks_guard and
--    chunk_elements_guard (before insert, update or delete), all row-level.
select tgrelid::regclass as table_name, tgname, pg_get_triggerdef(oid) as definition
from pg_trigger where tgrelid in ('public.chunk_sets'::regclass, 'public.chunks'::regclass, 'public.chunk_elements'::regclass)
  and not tgisinternal
order by 1, 2;
