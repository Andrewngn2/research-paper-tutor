-- T0043 behavior checks for a DISPOSABLE database only: it creates test accounts, a shared paper and ingestion jobs.
-- Run as the database owner after the migration. Every check prints "PASS <name>" or raises an exception that stops
-- the script. Everything runs inside one transaction that is rolled back at the end.
--
-- now() is fixed for the whole transaction, so "time passing" is simulated by moving lease_expires_at and
-- next_attempt_at into the past, and backoff delays can be checked exactly.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.expect(ok boolean, name text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL %', name; end if;
  raise notice 'PASS %', name;
end $$;

insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'b@example.test'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c@example.test');
-- Two shared papers, each with one version, for the version-consistency checks.
select public.get_or_create_paper_version('2611.10001', 1, 'Job paper', '["A"]', '', '{}', null, null, '{}');
select public.get_or_create_paper_version('2611.10002', 1, 'Other paper', '["A"]', '', '{}', null, null, '{}');
create temp table ids as
  select (select id from public.papers where arxiv_id = '2611.10001') as paper,
    (select pv.id from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.10001') as version,
    (select pv.id from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.10002') as other_version;
grant select on ids to service_role;

-- 0. Control: the API roles would receive new public tables by default, so the migration's revokes matter.
create table public.t0043_default_privilege_probe (x int);
select pg_temp.expect(has_table_privilege('anon', 'public.t0043_default_privilege_probe', 'select'), 'default privileges grant new tables to anon (control)');
drop table public.t0043_default_privilege_probe;

-- 1. Browser roles cannot read, write or call anything new.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select count(*) from public.ingestion_jobs', 'select count(*) from public.ingestion_job_requests',
      'insert into public.ingestion_job_requests (job_id, user_id) values (gen_random_uuid(), gen_random_uuid())',
      'select * from public.enqueue_ingestion_job(gen_random_uuid(), gen_random_uuid(), ''k'')',
      'select * from public.claim_ingestion_step(gen_random_uuid(), gen_random_uuid(), 60, array[''resolve''])',
      'select * from public.complete_ingestion_step(gen_random_uuid(), gen_random_uuid(), null)',
      'select * from public.fail_ingestion_step(gen_random_uuid(), gen_random_uuid(), ''retry'', ''X'')',
      'select * from public.get_ingestion_job_for_user(gen_random_uuid(), gen_random_uuid())',
      'select * from public.list_due_ingestion_jobs(10)'
    ] loop
      begin
        execute format('set local role %I', r);
        execute stmt;
        raise exception 'FAIL % could run: %', r, stmt;
      exception when insufficient_privilege then
        null;
      end;
      reset role;
    end loop;
  end loop;
  raise notice 'PASS anon and authenticated get insufficient_privilege on 2 tables and 6 functions';
end $$;

-- Everything below runs as the server role, as the application does.
set local role service_role;

-- 2. Duplicate submissions converge on one active job; a second user attaches privately.
create temp table enq (who text, job_id uuid, status text, step text, created boolean);
insert into enq select 'a1', * from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select paper from ids), '2611.10001|v1|doc-v1|chunk-v1|s', 1);
insert into enq select 'a2', * from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select paper from ids), '2611.10001|v1|doc-v1|chunk-v1|s', 1);
insert into enq select 'b1', * from public.enqueue_ingestion_job('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select paper from ids), '2611.10001|v1|doc-v1|chunk-v1|s', 1);
select pg_temp.expect((select count(distinct job_id) = 1 from enq), 'enqueue: three submissions return one job');
select pg_temp.expect((select array_agg(created order by who) = array[true, false, false] from enq), 'enqueue: created only for the first submission');
select pg_temp.expect((select status = 'queued' and step = 'resolve' from enq where who = 'a1'), 'enqueue: a new job is queued at resolve');
select pg_temp.expect((select count(*) = 1 from public.ingestion_jobs where pipeline_key = '2611.10001|v1|doc-v1|chunk-v1|s'), 'enqueue: one job row');
select pg_temp.expect((select count(*) = 2 from public.ingestion_job_requests where job_id = (select job_id from enq limit 1)), 'enqueue: two private request rows (A once, B once)');

-- 3. A user sees a job only when attached to it.
select pg_temp.expect((select count(*) = 1 from public.get_ingestion_job_for_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select job_id from enq limit 1))), 'visibility: A sees the job');
select pg_temp.expect((select count(*) = 1 from public.get_ingestion_job_for_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', (select job_id from enq limit 1))), 'visibility: B (attached) sees the job');
select pg_temp.expect((select count(*) = 0 from public.get_ingestion_job_for_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select job_id from enq limit 1))), 'visibility: C (not attached) sees nothing');
select pg_temp.expect((select count(*) = 0 from public.get_ingestion_job_for_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid())), 'visibility: a missing job returns nothing');

-- 4. Claims, fencing and stale-token rejection.
create temp table j as select job_id as id from enq limit 1;
create temp table claims (name text, n int, attempts int, status text);
insert into claims select 'unsupported step', count(*), null, null from public.claim_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000001', 60, array['store']);
select pg_temp.expect((select n = 0 from claims where name = 'unsupported step') and (select attempts = 0 from public.ingestion_jobs where id = (select id from j)), 'claim: a step the caller cannot run is not claimed and uses no attempt');
insert into claims select 't1', count(*), max(attempts), max(status) from public.claim_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000001', 60, array['resolve']);
select pg_temp.expect((select n = 1 and attempts = 1 and status = 'running' from claims where name = 't1'), 'claim: t1 takes the lease (attempts 1, running)');
select pg_temp.expect((select lease_expires_at = now() + interval '60 seconds' from public.ingestion_jobs where id = (select id from j)), 'claim: lease expires after the requested 60 s');
insert into claims select 't2 while leased', count(*), null, null from public.claim_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000002', 60, array['resolve']);
select pg_temp.expect((select n = 0 from claims where name = 't2 while leased'), 'claim: a second claimer gets nothing while the lease holds');
select pg_temp.expect((select count(*) = 0 from public.complete_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000002', 'download_pdf')), 'fencing: complete with a token that never held the lease is rejected');
select pg_temp.expect((select count(*) = 0 from public.fail_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000002', 'dead', 'BUG')), 'fencing: fail with a wrong token is rejected');
select pg_temp.expect((select status = 'running' and step = 'resolve' and lease_token = '10000000-0000-4000-8000-000000000001' from public.ingestion_jobs where id = (select id from j)), 'fencing: the job is unchanged by rejected calls');
do $$ begin
  begin
    perform public.claim_ingestion_step(gen_random_uuid(), gen_random_uuid(), 5, array['resolve']);
    raise exception 'FAIL claim accepted a 5 s lease';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  raise notice 'PASS claim: a lease outside 30–900 s is refused';
end $$;

select pg_temp.expect((select count(*) = 1 from public.complete_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000001', 'download_pdf', '{"pages": 0}', (select version from ids))), 'complete: t1 completes resolve');
select pg_temp.expect((select status = 'queued' and step = 'download_pdf' and attempts = 0 and lease_token is null and lease_expires_at is null
  and next_attempt_at = now() and progress = '{"pages": 0}' and paper_version_id = (select version from ids) from public.ingestion_jobs where id = (select id from j)),
  'complete: next step queued and due now, attempts reset, lease cleared, progress and resolved version stored');
select pg_temp.expect((select count(*) = 0 from public.complete_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000001', 'store')), 'fencing: completing twice with the same token is rejected (duplicate execution is harmless)');

-- 5. Crash / lease-expiry resume: the expired step is re-claimed and redone; the crashed worker's token is stale.
select count(*) from public.claim_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000003', 60, array['download_pdf']);
update public.ingestion_jobs set lease_expires_at = now() - interval '1 second' where id = (select id from j); -- the worker crashed; its lease ran out
select pg_temp.expect((select count(*) = 1 from public.list_due_ingestion_jobs(100) where job_id = (select id from j) and stale_lease), 'sweep: the expired lease is listed as stale');
select pg_temp.expect((select count(*) = 1 and max(attempts) = 2 and max(step) = 'download_pdf' from public.claim_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000004', 60, array['download_pdf'])), 'resume: t4 re-claims the same step (attempt 2)');
select pg_temp.expect((select count(*) = 0 from public.complete_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000003', 'store')), 'fencing: the crashed worker (t3) cannot complete after the re-claim');
select pg_temp.expect((select count(*) = 0 from public.fail_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000003', 'retry', 'LATE')), 'fencing: the crashed worker (t3) cannot fail the step either');
select pg_temp.expect((select count(*) = 1 from public.complete_ingestion_step((select id from j), '10000000-0000-4000-8000-000000000004', 'store', '{"pdfStored": true}')), 'resume: t4 completes the redone step');
select pg_temp.expect((select progress = '{"pages": 0, "pdfStored": true}' from public.ingestion_jobs where id = (select id from j)), 'progress: keys are merged across steps');

-- 6. Backoff least(2^attempts × 30 s, 1 h) and dead-lettering at max_attempts (5).
do $$
declare
  v_id uuid := (select id from j);
  v_delay interval;
  v_expected interval[] := array[interval '60 seconds', interval '120 seconds', interval '240 seconds', interval '480 seconds'];
  v_row public.ingestion_jobs;
begin
  for i in 1..5 loop
    update public.ingestion_jobs set next_attempt_at = now() where id = v_id; -- the backoff elapsed
    perform 1 from public.claim_ingestion_step(v_id, ('20000000-0000-4000-8000-00000000000' || i)::uuid, 60, array['store']);
    if not found then raise exception 'FAIL backoff: claim % found nothing', i; end if;
    select * into v_row from public.fail_ingestion_step(v_id, ('20000000-0000-4000-8000-00000000000' || i)::uuid, 'retry', 'ARXIV_UNAVAILABLE');
    if i < 5 then
      v_delay := v_row.next_attempt_at - now();
      if v_row.status <> 'queued' or v_row.attempts <> i or v_delay <> v_expected[i] then
        raise exception 'FAIL backoff: attempt % gave status % attempts % delay %', i, v_row.status, v_row.attempts, v_delay;
      end if;
      -- Not due until the backoff elapses.
      perform 1 from public.claim_ingestion_step(v_id, gen_random_uuid(), 60, array['store']);
      if found then raise exception 'FAIL backoff: claimed before the backoff elapsed'; end if;
    elsif v_row.status <> 'dead' or v_row.last_error_code <> 'ARXIV_UNAVAILABLE' or v_row.lease_token is not null then
      raise exception 'FAIL dead-letter: 5th failure gave status % code %', v_row.status, v_row.last_error_code;
    end if;
  end loop;
  perform 1 from public.claim_ingestion_step(v_id, gen_random_uuid(), 60, array['store']);
  if found then raise exception 'FAIL dead-letter: a dead job was claimed'; end if;
  if exists (select 1 from public.list_due_ingestion_jobs(100) where job_id = v_id) then raise exception 'FAIL dead-letter: a dead job is listed as due'; end if;
  raise notice 'PASS backoff: delays 60, 120, 240, 480 s, not claimable early; the 5th failure is dead with its error code, never claimed or swept';
end $$;

-- 7. Backoff cap, Retry-After and the 1-day cap.
do $$
declare
  v_job uuid;
  v_row public.ingestion_jobs;
  v_token uuid;
begin
  select e.job_id into v_job from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'cap-test') e;
  update public.ingestion_jobs set max_attempts = 20, attempts = 7 where id = v_job;
  v_token := gen_random_uuid();
  perform 1 from public.claim_ingestion_step(v_job, v_token, 60, array['resolve']);
  select * into v_row from public.fail_ingestion_step(v_job, v_token, 'retry', 'X');
  if v_row.next_attempt_at - now() <> interval '1 hour' then raise exception 'FAIL cap: attempt 8 delay %', v_row.next_attempt_at - now(); end if;

  update public.ingestion_jobs set attempts = 0, next_attempt_at = now() where id = v_job;
  v_token := gen_random_uuid();
  perform 1 from public.claim_ingestion_step(v_job, v_token, 60, array['resolve']);
  select * into v_row from public.fail_ingestion_step(v_job, v_token, 'retry', 'RATE_LIMITED', now() + interval '2 hours');
  if v_row.next_attempt_at - now() <> interval '2 hours' then raise exception 'FAIL retry-after: delay %', v_row.next_attempt_at - now(); end if;

  update public.ingestion_jobs set attempts = 0, next_attempt_at = now() where id = v_job;
  v_token := gen_random_uuid();
  perform 1 from public.claim_ingestion_step(v_job, v_token, 60, array['resolve']);
  select * into v_row from public.fail_ingestion_step(v_job, v_token, 'retry', 'RATE_LIMITED', now() + interval '3 days');
  if v_row.next_attempt_at - now() <> interval '1 day' then raise exception 'FAIL retry-after cap: delay %', v_row.next_attempt_at - now(); end if;

  update public.ingestion_jobs set attempts = 0, next_attempt_at = now() where id = v_job;
  v_token := gen_random_uuid();
  perform 1 from public.claim_ingestion_step(v_job, v_token, 60, array['resolve']);
  select * into v_row from public.fail_ingestion_step(v_job, v_token, 'retry', 'RATE_LIMITED', now() + interval '5 seconds');
  if v_row.next_attempt_at - now() <> interval '60 seconds' then raise exception 'FAIL retry-after below backoff: delay %', v_row.next_attempt_at - now(); end if;
  raise notice 'PASS backoff cap 1 h; Retry-After 2 h honored, 3 days capped at 1 day, 5 s raised to the 60 s backoff';

  update public.ingestion_jobs set next_attempt_at = now() where id = v_job;
  v_token := gen_random_uuid();
  perform 1 from public.claim_ingestion_step(v_job, v_token, 60, array['resolve']);
  select * into v_row from public.fail_ingestion_step(v_job, v_token, 'failed', 'NOT_FOUND');
  if v_row.status <> 'failed' or v_row.last_error_code <> 'NOT_FOUND' then raise exception 'FAIL failed outcome: %', v_row.status; end if;
  perform 1 from public.claim_ingestion_step(v_job, gen_random_uuid(), 60, array['resolve']);
  if found then raise exception 'FAIL a failed job was claimed'; end if;
  raise notice 'PASS failed outcome is final and never claimed';

  begin
    perform public.fail_ingestion_step(v_job, v_token, 'later', 'X');
    raise exception 'FAIL an unknown outcome was accepted';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  raise notice 'PASS an unknown failure outcome is refused';

  -- A final job frees its pipeline key: the next submission creates a new job.
  if not (select e.created from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'cap-test') e) then
    raise exception 'FAIL a final job still blocked its pipeline key';
  end if;
  raise notice 'PASS a failed job frees its pipeline key for a new submission';
end $$;

-- 8. A crash on the last attempt: the stale lease is dead-lettered by the next claim, not retried forever.
do $$
declare
  v_job uuid;
begin
  select e.job_id into v_job from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'crash-test') e;
  update public.ingestion_jobs set status = 'running', attempts = 5, lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second' where id = v_job;
  perform 1 from public.claim_ingestion_step(v_job, gen_random_uuid(), 60, array['resolve']);
  if found then raise exception 'FAIL crash at max: the step was claimed a 6th time'; end if;
  if not exists (select 1 from public.ingestion_jobs where id = v_job and status = 'dead' and last_error_code = 'LEASE_EXPIRED' and lease_token is null) then
    raise exception 'FAIL crash at max: job not dead with LEASE_EXPIRED';
  end if;
  raise notice 'PASS a stale lease with no attempts left becomes dead (LEASE_EXPIRED) on the next claim';
end $$;

-- 9. The sweep lists due and stale jobs only.
do $$
declare
  v_due uuid; v_future uuid; v_leased uuid; v_stale uuid; v_done uuid;
  v_listed uuid[];
begin
  select e.job_id into v_due from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'sweep-due') e;
  select e.job_id into v_future from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'sweep-future') e;
  select e.job_id into v_leased from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'sweep-leased') e;
  select e.job_id into v_stale from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'sweep-stale') e;
  select e.job_id into v_done from public.enqueue_ingestion_job('cccccccc-cccc-4ccc-8ccc-cccccccccccc', (select paper from ids), 'sweep-done') e;
  update public.ingestion_jobs set next_attempt_at = now() + interval '1 minute' where id = v_future;
  perform 1 from public.claim_ingestion_step(v_leased, gen_random_uuid(), 60, array['resolve']);
  update public.ingestion_jobs set status = 'running', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second', attempts = 1 where id = v_stale;
  update public.ingestion_jobs set status = 'succeeded' where id = v_done;
  select array_agg(job_id) into v_listed from public.list_due_ingestion_jobs(100);
  if not (v_due = any (v_listed) and v_stale = any (v_listed)) or v_future = any (v_listed) or v_leased = any (v_listed) or v_done = any (v_listed) then
    raise exception 'FAIL sweep listed the wrong jobs';
  end if;
  if (select count(*) from public.list_due_ingestion_jobs(1)) <> 1 then raise exception 'FAIL sweep limit'; end if;
  raise notice 'PASS sweep: lists due and stale-lease jobs; skips future, leased and final jobs; honors its limit';
end $$;

-- 10. Constraints.
do $$
declare
  stmt text;
  v_paper uuid := (select paper from ids);
begin
  foreach stmt in array array[
    format('insert into public.ingestion_jobs (paper_id, pipeline_key) values (%L, %L)', v_paper, 'has space'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, status) values (%L, %L, %L)', v_paper, 'k1', 'paused'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, step) values (%L, %L, %L)', v_paper, 'k2', 'fetch'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, last_error_code) values (%L, %L, %L)', v_paper, 'k3', 'lower'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, progress) values (%L, %L, %L)', v_paper, 'k4', '[1]'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, lease_token) values (%L, %L, gen_random_uuid())', v_paper, 'k5'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, status, lease_token, lease_expires_at) values (%L, %L, %L, gen_random_uuid(), now())', v_paper, 'k6', 'queued'),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key, paper_version_id) values (%L, %L, %L)', v_paper, 'k7', (select other_version from ids)),
    format('insert into public.ingestion_jobs (paper_id, pipeline_key) values (%L, %L)', v_paper, 'sweep-due')
  ] loop
    begin
      execute stmt;
      raise exception 'FAIL accepted: %', stmt;
    exception when check_violation or foreign_key_violation or unique_violation then
      null;
    end;
  end loop;
  raise notice 'PASS constraints reject: bad pipeline key, status, step, error code, non-object progress, half a lease, a lease on a queued job, another paper''s version, a second active job per key';
end $$;

-- 11. Account deletion removes only that account's requests; the shared job stays.
reset role;
delete from auth.users where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select pg_temp.expect((select count(*) = 1 from public.ingestion_job_requests where job_id = (select id from j))
  and exists (select 1 from public.ingestion_jobs where id = (select id from j)), 'deletion: deleting A removes A''s request and keeps the job and B''s request');

rollback;
