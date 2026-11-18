-- T0046 down script: removes everything 20261118120000_document_builds.sql creates, in dependency order. Run only on
-- a disposable database unless the owner approves a production rollback. It deletes every document build, page,
-- element and relation; papers, versions and sources (T0042) are kept. Run it before T0043's and T0042's down
-- scripts. A production rollback normally means flag off and keep the data (plan §9.6).

drop function if exists public.insert_document_build(uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb);

alter table public.paper_versions drop constraint if exists paper_versions_active_build_fkey;

drop table if exists public.element_relations;
drop table if exists public.document_elements;
drop table if exists public.document_pages;
drop table if exists public.document_builds;

alter table public.source_files drop constraint if exists source_files_id_version_key;
