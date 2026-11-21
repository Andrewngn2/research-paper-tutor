-- T0045 behavior checks for a DISPOSABLE database only. T0045 adds no migration; this script checks, on the real
-- T0042/T0043 schema, the SQL that the source steps and the PDF delivery route rely on: the insert-if-absent
-- source_files statement PostgREST sends (on conflict (paper_version_id, kind) do nothing), the content-addressed
-- path and size checks, one shared object path for identical bytes, readable (has_pdf) after the PDF row, the job's
-- hand-off from the source steps to build_pdf, and the private paper-sources bucket. Statements run as service_role,
-- the role the server uses. Every check prints "PASS <name>" or raises an exception. Everything is rolled back.
-- Storage objects themselves are not exercised here: a local database has no Storage API (see T0045.md).
\set ON_ERROR_STOP 1
begin;

create function pg_temp.expect(ok boolean, name text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL %', name; end if;
  raise notice 'PASS %', name;
end $$;

-- Runs a statement that must be rejected by a check constraint (23514).
create function pg_temp.rejects(statement text, name text) returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'FAIL % (accepted)', name;
exception when check_violation then
  raise notice 'PASS %', name;
end $$;

insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'b@example.test');

create temp table t (name text primary key, id uuid);
grant all on t to service_role;
set local role service_role;

-- 1. A resolved version and its job at download_pdf (as T0044 leaves it).
insert into t select 'v1', id from public.get_or_create_paper_version('2611.30001', 1, 'Paper', '["A. Scientist"]', 'Abstract', '{cs.AI}',
  'http://creativecommons.org/licenses/by/4.0/', '2024-02-01T00:00:00Z', '{"source":"arxiv_api","withdrawn":false}');
insert into t select 'v2', id from public.get_or_create_paper_version('2611.30001', 2, 'Paper', '["A. Scientist"]', 'Abstract', '{cs.AI}',
  null, '2024-03-01T00:00:00Z', '{"source":"arxiv_api","withdrawn":false}');
insert into t select 'paper', paper_id from public.paper_versions where id = (select id from t where name = 'v1');
insert into t select 'job', job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'paper'),
  '2611.30001|v1|doc-v1|chunk-v1|gemini-embedding-2@768', 1, (select id from t where name = 'v1'), 'download_pdf');
select public.add_library_item('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'v1'));
select pg_temp.expect((select not has_pdf from public.list_library('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 10)), 'not readable before the PDF row');

-- 2. download_pdf's row, exactly as PostgREST sends it for upsert(..., { onConflict: "paper_version_id,kind", ignoreDuplicates: true }).
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ((select id from t where name = 'v1'), 'pdf', repeat('ab', 32), 239876,
    'sha256/ab/' || repeat('ab', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.30001v1')
  on conflict (paper_version_id, kind) do nothing;
select pg_temp.expect((select count(*) from public.source_files) = 1, 'PDF row stored');
select pg_temp.expect((select has_pdf from public.list_library('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 10)), 'readable once the PDF row exists');

-- 3. A duplicate run (lost lease) with different bytes: the first row wins, nothing is raised.
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ((select id from t where name = 'v1'), 'pdf', repeat('cd', 32), 100,
    'sha256/cd/' || repeat('cd', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.30001v1')
  on conflict (paper_version_id, kind) do nothing;
select pg_temp.expect((select count(*) from public.source_files) = 1 and (select sha256 from public.source_files) = repeat('ab', 32), 'duplicate insert keeps the first row');

-- 4. download_html's row: the .html extension passes the path check.
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ((select id from t where name = 'v1'), 'html', repeat('ef', 32), 245085,
    'sha256/ef/' || repeat('ef', 32) || '.html', 'https://arxiv.org/html/2611.30001v1')
  on conflict (paper_version_id, kind) do nothing;
select pg_temp.expect((select count(*) from public.source_files where kind = 'html') = 1, 'HTML row stored');

-- 5. A second version with identical PDF bytes references the same object path.
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values ((select id from t where name = 'v2'), 'pdf', repeat('ab', 32), 239876,
    'sha256/ab/' || repeat('ab', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.30001v2')
  on conflict (paper_version_id, kind) do nothing;
select pg_temp.expect((select count(distinct storage_path) from public.source_files where kind = 'pdf') = 1
  and (select count(*) from public.source_files where kind = 'pdf') = 2, 'two versions share one object path by hash');

-- 6. The checks the code depends on: path must match the hash, https only, at most 50 MiB.
select pg_temp.rejects($$insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  select id, 'eprint', repeat('ab', 32), 1, 'sha256/ab/' || repeat('cd', 32) || '.tar', 'https://export.arxiv.org/src/x' from public.paper_versions limit 1$$,
  'a path that does not match the hash is rejected');
select pg_temp.rejects($$insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  select id, 'eprint', repeat('ab', 32), 1, 'sha256/ab/' || repeat('ab', 32) || '.tar', 'http://export.arxiv.org/src/x' from public.paper_versions limit 1$$,
  'a non-https fetched_url is rejected');
select pg_temp.rejects($$insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  select id, 'eprint', repeat('ab', 32), 52428801, 'sha256/ab/' || repeat('ab', 32) || '.tar', 'https://export.arxiv.org/src/x' from public.paper_versions limit 1$$,
  'a source over 50 MiB is rejected');

-- 7. The job walks download_pdf → download_html → store → build_pdf, with pdfStored recorded, and is not claimed at build_pdf.
insert into t values ('tok', gen_random_uuid());
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 60,
  array['resolve', 'download_pdf', 'download_html', 'store'])) = 1, 'claimed at download_pdf');
select pg_temp.expect((select step from public.complete_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 'download_html')) = 'download_html', 'download_pdf → download_html');
update t set id = gen_random_uuid() where name = 'tok';
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 60,
  array['resolve', 'download_pdf', 'download_html', 'store'])) = 1, 'claimed at download_html');
select pg_temp.expect((select step from public.complete_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 'store')) = 'store', 'download_html → store');
update t set id = gen_random_uuid() where name = 'tok';
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 60,
  array['resolve', 'download_pdf', 'download_html', 'store'])) = 1, 'claimed at store');
select pg_temp.expect((select step = 'build_pdf' and status = 'queued' and progress = '{"pdfStored": true}'::jsonb and attempts = 0
  from public.complete_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 'build_pdf', '{"pdfStored": true}')),
  'store → build_pdf with pdfStored');
update t set id = gen_random_uuid() where name = 'tok';
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'job'), (select id from t where name = 'tok'), 60,
  array['resolve', 'download_pdf', 'download_html', 'store'])) = 0, 'a job at build_pdf waits unclaimed');
select pg_temp.expect((select attempts from public.ingestion_jobs where id = (select id from t where name = 'job')) = 0, 'waiting uses no attempt');

-- 8. The reads the delivery route makes (license and PDF row), after the library check.
select pg_temp.expect((select count(*) from public.authorize_paper_scope('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', array[(select id from t where name = 'v1')])) = 1, 'own version authorized');
select pg_temp.expect((select count(*) from public.authorize_paper_scope('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', array[(select id from t where name = 'v1')])) = 0, 'another account''s version is not authorized');
select pg_temp.expect((select license_url is null from public.paper_versions where id = (select id from t where name = 'v2')), 'null license stays null (unknown)');

-- 9. The bucket stays private, PDF and HTML only, 50 MiB, behind the restrictive policy.
reset role;
select pg_temp.expect((select not public and file_size_limit = 52428800 and allowed_mime_types = array['application/pdf', 'text/html']
  from storage.buckets where id = 'paper-sources'), 'paper-sources is private, 50 MiB, PDF and HTML only');
select pg_temp.expect((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and policyname = 'paper_sources_server_access_only' and permissive = 'RESTRICTIVE') = 1, 'restrictive storage policy present');

rollback;
