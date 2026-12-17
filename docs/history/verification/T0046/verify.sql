-- T0046 verification SQL (read-only). Run as the database owner after applying 20261118120000_document_builds.sql.
-- Each query names its expected result.

-- 1. RLS is enabled on the four new tables. Expect 4 rows, all rls = true.
select c.relname, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('document_builds', 'document_pages', 'document_elements', 'element_relations')
order by c.relname;

-- 2. Browser roles hold no table privilege, directly or through PUBLIC. Expect 0 rows.
select t.relname, r.rolname, p.privilege
from (values ('document_builds'), ('document_pages'), ('document_elements'), ('element_relations')) as t(relname)
cross join (values ('anon'), ('authenticated')) as r(rolname)
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(privilege)
where has_table_privilege(r.rolname, 'public.' || t.relname, p.privilege);

-- 3. service_role holds select/insert/update/delete on the four tables. Expect 16 rows, all granted = true.
select t.relname, p.privilege, has_table_privilege('service_role', 'public.' || t.relname, p.privilege) as granted
from (values ('document_builds'), ('document_pages'), ('document_elements'), ('element_relations')) as t(relname)
cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(privilege)
order by 1, 2;

-- 4. No row policies exist on the new tables (access is server-role only). Expect 0 rows.
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename in ('document_builds', 'document_pages', 'document_elements', 'element_relations');

-- 5. The function: security invoker, empty search_path, executable by service_role only. Expect 1 row with
--    security_definer = false, config = {search_path=""}, anon = false, authenticated = false, service_role = true.
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer, p.proconfig as config,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'insert_document_build';

-- 6. Keys, checks and foreign keys on the new tables, plus the two constraints added to T0042 tables. Expect:
--    document_builds: pkey (id), document_builds_key unique (paper_version_id, builder_version, pdf_source_id),
--      document_builds_id_version_key unique (id, paper_version_id), paper_version_id → paper_versions(id),
--      (pdf_source_id, paper_version_id) and (html_source_id, paper_version_id) → source_files(id, paper_version_id),
--      checks on builder_version, extractor_version, status, quality;
--    document_pages: pkey (build_id, page_number), build_id → document_builds on delete cascade, checks on
--      page_number, view_box, rotation, text, text_sha256, line_boxes;
--    document_elements: pkey (build_id, id), build_id → document_builds on delete cascade, document_elements_id_ordinal,
--      checks on id, ordinal, kind, section_path, text, label, html_ref, pdf_spans, boxes, location_status,
--      location_confidence, source, attrs;
--    element_relations: pkey (build_id, from_id, kind, to_id), from/to → document_elements(build_id, id) on delete
--      cascade, element_relations_not_self, kind check;
--    source_files_id_version_key unique (id, paper_version_id); paper_versions_active_build_fkey
--      (active_build_id, id) → document_builds(id, paper_version_id).
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where (conrelid in ('public.document_builds'::regclass, 'public.document_pages'::regclass,
    'public.document_elements'::regclass, 'public.element_relations'::regclass) and contype in ('p', 'u', 'f', 'c'))
  or conname in ('source_files_id_version_key', 'paper_versions_active_build_fkey')
order by 1, 2;

-- 7. Indexes. Expect document_elements_order_idx (unique, build_id, ordinal), document_elements_label_idx
--    (build_id, lower(label)) where label is not null, element_relations_to_idx (build_id, to_id, kind), plus the
--    key indexes.
select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('document_builds', 'document_pages', 'document_elements', 'element_relations')
order by 1, 2;
