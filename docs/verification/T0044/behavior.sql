-- T0044 behavior checks for a DISPOSABLE database only. T0044 adds no migration; this script checks, on the real
-- T0042/T0043 schema, the SQL that the new code relies on: the plain table statements PostgREST sends for the resolve
-- step and the routes (re-keying a job, monotonic latest-version updates, request copies, withdrawn status, reads),
-- and the SQL functions they combine with. Statements run as service_role, the role the server uses.
-- Every check prints "PASS <name>" or raises an exception. Everything is rolled back at the end.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.expect(ok boolean, name text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL %', name; end if;
  raise notice 'PASS %', name;
end $$;

insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'b@example.test');

create temp table t (name text primary key, id uuid);
grant all on t to service_role;
set local role service_role;

-- 1. Submissions: an unversioned job (L) for A and an explicit v2 job (E) for B on one paper.
insert into t select 'paper', public.get_or_create_paper('2611.20001');
insert into t select 'L', job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'paper'), '2611.20001|latest|doc-v1|chunk-v1|gemini-embedding-2@768');
insert into t select 'E', job_id from public.enqueue_ingestion_job('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select id from t where name = 'paper'), '2611.20001|v2|doc-v1|chunk-v1|gemini-embedding-2@768', 2);
select pg_temp.expect((select count(*) from public.ingestion_jobs) = 2, 'latest and explicit submissions are separate jobs before resolution');

-- 2. L's resolve: claim, store the version with its per-version license, record the latest version.
insert into t values ('tokL', gen_random_uuid());
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'L'), (select id from t where name = 'tokL'), 60, array['resolve'])) = 1, 'L claimed at resolve');
insert into t select 'v2', id from public.get_or_create_paper_version('2611.20001', 2, 'Paper', '["A. Scientist"]', 'Abstract', '{cs.AI}',
  'http://creativecommons.org/licenses/by/4.0/', '2024-02-01T00:00:00Z', '{"source":"arxiv_api","withdrawn":false}');
select pg_temp.expect((select license_url from public.paper_versions where id = (select id from t where name = 'v2')) = 'http://creativecommons.org/licenses/by/4.0/', 'license_url stored per version');
with updated as (
  update public.papers set latest_known_version = 2, metadata_checked_at = now()
  where id = (select id from t where name = 'paper') and (latest_known_version is null or latest_known_version <= 2) returning 1)
select pg_temp.expect((select count(*) from updated) = 1, 'latest check records version 2 and metadata_checked_at');
with updated as (
  update public.papers set latest_known_version = 1
  where id = (select id from t where name = 'paper') and (latest_known_version is null or latest_known_version < 1) returning 1)
select pg_temp.expect((select count(*) from updated) = 0 and (select latest_known_version from public.papers where id = (select id from t where name = 'paper')) = 2,
  'an explicit older version never lowers latest_known_version');

-- 3. Re-key L to the v2 key while E is active: the active-key index refuses it (23505), so L merges into E.
do $$
begin
  update public.ingestion_jobs set pipeline_key = '2611.20001|v2|doc-v1|chunk-v1|gemini-embedding-2@768', updated_at = now()
    where id = (select id from t where name = 'L') and status = 'running' and lease_token = (select id from t where name = 'tokL');
  raise exception 'FAIL re-key over an active key succeeded';
exception when unique_violation then
  raise notice 'PASS re-key over an active explicit job raises unique_violation (SQLSTATE 23505)';
end $$;
select pg_temp.expect((select id from public.ingestion_jobs where pipeline_key = '2611.20001|v2|doc-v1|chunk-v1|gemini-embedding-2@768' and status in ('queued', 'running'))
  = (select id from t where name = 'E'), 'the survivor lookup finds E');
-- PostgREST upsert with on_conflict=job_id,user_id and resolution=ignore-duplicates.
insert into public.ingestion_job_requests (job_id, user_id)
  select (select id from t where name = 'E'), user_id from public.ingestion_job_requests where job_id = (select id from t where name = 'L')
  on conflict (job_id, user_id) do nothing;
insert into public.ingestion_job_requests (job_id, user_id)
  select (select id from t where name = 'E'), user_id from public.ingestion_job_requests where job_id = (select id from t where name = 'L')
  on conflict (job_id, user_id) do nothing;
select pg_temp.expect((select count(*) from public.ingestion_job_requests where job_id = (select id from t where name = 'E')) = 2, 'A is attached to E once (copy is idempotent)');
select pg_temp.expect((select count(*) from public.add_library_item('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'v2')) where created) = 1, 'A gets the version in the library');
select pg_temp.expect((select status from public.complete_ingestion_step((select id from t where name = 'L'), (select id from t where name = 'tokL'), null, '{}', (select id from t where name = 'v2'))) = 'succeeded',
  'merged L completes as succeeded with the resolved version');
select pg_temp.expect((select paper_version_id from public.ingestion_jobs where id = (select id from t where name = 'L')) = (select id from t where name = 'v2')
  and (select status from public.ingestion_jobs where id = (select id from t where name = 'E')) = 'queued', 'L records v2; E is still active');
select pg_temp.expect((select count(*) from public.get_ingestion_job_for_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'E'))) = 1
  and (select count(*) from public.get_ingestion_job_for_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select id from t where name = 'L'))) = 0,
  'A can read E after the merge; B still cannot read L');

-- 4. E's resolve converges on the same version row and moves to download_pdf.
insert into t values ('tokE', gen_random_uuid());
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'E'), (select id from t where name = 'tokE'), 60, array['resolve'])) = 1, 'E claimed');
select pg_temp.expect((select id from public.get_or_create_paper_version('2611.20001', 2, 'Other title', '[]', '', '{}', null, null, '{}') where not created) = (select id from t where name = 'v2'),
  'a second resolve returns the stored version unchanged');
select pg_temp.expect((select step from public.complete_ingestion_step((select id from t where name = 'E'), (select id from t where name = 'tokE'), 'download_pdf', '{}', (select id from t where name = 'v2'))) = 'download_pdf', 'E moves to download_pdf');
select pg_temp.expect((select count(*) from public.claim_ingestion_step((select id from t where name = 'E'), gen_random_uuid(), 60, array['resolve'])) = 0
  and (select attempts from public.ingestion_jobs where id = (select id from t where name = 'E')) = 0, 'with only resolve registered, E waits at download_pdf without using attempts');
select pg_temp.expect((select count(*) from public.paper_versions where paper_id = (select id from t where name = 'paper')) = 1, 'one version row for the paper');

-- 5. No explicit job: the latest job re-keys (fenced), and a later explicit submission joins it.
insert into t select 'paper2', public.get_or_create_paper('2611.20002');
insert into t select 'L2', job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'paper2'), '2611.20002|latest|doc-v1|chunk-v1|gemini-embedding-2@768');
insert into t values ('tokL2', gen_random_uuid());
select public.claim_ingestion_step((select id from t where name = 'L2'), (select id from t where name = 'tokL2'), 60, array['resolve']);
with updated as (
  update public.ingestion_jobs set pipeline_key = '2611.20002|v1|doc-v1|chunk-v1|gemini-embedding-2@768'
  where id = (select id from t where name = 'L2') and status = 'running' and lease_token = gen_random_uuid() returning id)
select pg_temp.expect((select count(*) from updated) = 0, 'a re-key with a stale lease token changes nothing (fenced)');
with updated as (
  update public.ingestion_jobs set pipeline_key = '2611.20002|v1|doc-v1|chunk-v1|gemini-embedding-2@768', updated_at = now()
  where id = (select id from t where name = 'L2') and status = 'running' and lease_token = (select id from t where name = 'tokL2') returning id)
select pg_temp.expect((select count(*) from updated) = 1, 'the lease holder re-keys its latest job to v1');
select pg_temp.expect((select job_id from public.enqueue_ingestion_job('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select id from t where name = 'paper2'), '2611.20002|v1|doc-v1|chunk-v1|gemini-embedding-2@768', 1, null, 'download_pdf') where not created)
  = (select id from t where name = 'L2'), 'an explicit v1 submission converges on the re-keyed job');
select pg_temp.expect((select job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'paper2'), '2611.20002|latest|doc-v1|chunk-v1|gemini-embedding-2@768') where created)
  is not null, 'after the re-key the latest key is free for a new job');

-- 6. A key held only by a finished job does not block a re-key (the index covers active jobs only).
insert into t select 'paper3', public.get_or_create_paper('2611.20003');
insert into t select 'old', job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'paper3'), '2611.20003|v1|doc-v1|chunk-v1|gemini-embedding-2@768', 1);
update public.ingestion_jobs set status = 'failed', last_error_code = 'NOT_FOUND' where id = (select id from t where name = 'old');
insert into t select 'L3', job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from t where name = 'paper3'), '2611.20003|latest|doc-v1|chunk-v1|gemini-embedding-2@768');
insert into t values ('tokL3', gen_random_uuid());
select public.claim_ingestion_step((select id from t where name = 'L3'), (select id from t where name = 'tokL3'), 60, array['resolve']);
with updated as (
  update public.ingestion_jobs set pipeline_key = '2611.20003|v1|doc-v1|chunk-v1|gemini-embedding-2@768'
  where id = (select id from t where name = 'L3') and status = 'running' and lease_token = (select id from t where name = 'tokL3') returning id)
select pg_temp.expect((select count(*) from updated) = 1, 're-key succeeds when only a failed job holds the key');

-- 7. A withdrawn version: pending → unavailable once; the job ends succeeded with the version recorded.
insert into t select 'w', id from public.get_or_create_paper_version('2611.20003', 1, 'Withdrawn', '["A"]', '', '{}', null, null, '{"withdrawn":true}');
with updated as (update public.paper_versions set status = 'unavailable' where id = (select id from t where name = 'w') and status = 'pending' returning 1)
select pg_temp.expect((select count(*) from updated) = 1, 'withdrawn version marked unavailable');
with updated as (update public.paper_versions set status = 'unavailable' where id = (select id from t where name = 'w') and status = 'pending' returning 1)
select pg_temp.expect((select count(*) from updated) = 0, 'marking unavailable again is a no-op');
select pg_temp.expect((select status from public.complete_ingestion_step((select id from t where name = 'L3'), (select id from t where name = 'tokL3'), null, '{}', (select id from t where name = 'w'))) = 'succeeded',
  'the withdrawn job succeeds with the version recorded');

-- 8. Submitting a stored pending version enqueues at download_pdf with the version already known.
insert into t select 'paper4', public.get_or_create_paper('2611.20004');
insert into t select 'v4', id from public.get_or_create_paper_version('2611.20004', 1, 'Pending', '["A"]', '', '{}', null, null, '{}');
select pg_temp.expect((select step = 'download_pdf' and created from public.enqueue_ingestion_job('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select id from t where name = 'paper4'),
  '2611.20004|v1|doc-v1|chunk-v1|gemini-embedding-2@768', 1, (select id from t where name = 'v4'), 'download_pdf')), 'a known pending version is enqueued after resolve');

-- 9. The routes' reads: the per-account count, the oldest request, the caller's active job for a version, and the
--    version detail (no PDF yet, so not readable).
select pg_temp.expect((select count(*) from public.ingestion_job_requests where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and created_at >= now() - interval '1 day') = 6,
  'the daily request count for A (L, E copy, L2, latest-2, old, L3)');
select pg_temp.expect((select created_at from public.ingestion_job_requests where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and created_at >= now() - interval '1 day' order by created_at asc limit 1) is not null,
  'the oldest request in the window is readable');
select pg_temp.expect((select r.job_id from public.ingestion_jobs j join public.ingestion_job_requests r on r.job_id = j.id
  where j.paper_version_id = (select id from t where name = 'v2') and j.status in ('queued', 'running') and r.user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = (select id from t where name = 'E'),
  'A''s active job for v2 is E');
select pg_temp.expect((select count(*) from public.authorize_paper_scope('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', array[(select id from t where name = 'v2')])) = 0,
  'B has no library item for v2 until B''s own job adds it (detail would be 404)');
select pg_temp.expect((select count(*) from public.source_files where paper_version_id = (select id from t where name = 'v2') and kind = 'pdf') = 0
  and (select p.arxiv_id from public.paper_versions pv join public.papers p on p.id = pv.paper_id where pv.id = (select id from t where name = 'v2')) = '2611.20001',
  'version detail reads work as service_role');

reset role;
rollback;
\echo 'T0044 behavior: done (rolled back)'
