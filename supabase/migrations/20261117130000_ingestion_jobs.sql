-- T0043 (Milestone 16, plan §5.4, §9.2, §9.4–9.5, ADR-09): the Postgres job runner for paper ingestion.
--
-- ingestion_jobs is shared and holds no user identifiers: one active job per pipeline key does the work for every
-- account that asked for it. ingestion_job_requests is private: it records which accounts are waiting on a job, and
-- is the only way a user-facing route may find a job (§9.5). As with every other table, browser roles have no direct
-- access; server code uses the service role.
--
-- A job runs one step at a time under a lease. claim_ingestion_step sets a fresh random lease token (the fencing
-- token); complete_ingestion_step and fail_ingestion_step change the job only when that token still matches, so a
-- worker whose lease expired and was re-claimed cannot overwrite the new owner's state. A worker that crashes loses
-- the lease when lease_expires_at passes, and the next claim redoes that step only. attempts counts claims of the
-- current step; it resets when a step completes, and the job goes dead when the step's attempts reach max_attempts.
--
-- Status: queued = waiting for a worker (new, between steps, or backing off); running = a lease was taken (and has
-- not been released, so a running job whose lease expired is a stale lease); succeeded, failed and dead are final.
--
-- The functions assume READ COMMITTED (the Supabase Data API default), as the T0042 functions do.

create table public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers(id),
  -- Null until the resolve step knows the version.
  paper_version_id uuid,
  -- Null means the latest version at resolution time.
  requested_version integer check (requested_version > 0),
  -- '<arxiv_id>|v<N or latest>|doc-v1|chunk-v1|<space>' (§9.2); built by the submit route (T0044).
  pipeline_key text not null check (char_length(pipeline_key) between 1 and 300 and pipeline_key ~ '^[!-~]+$'),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead')),
  -- Same values as IngestionStepSchema in src/lib/research/contracts.ts.
  step text not null default 'resolve' check (step in (
    'resolve', 'download_pdf', 'download_html', 'store', 'build_pdf', 'build_html', 'align', 'chunk', 'embed', 'validate', 'publish'
  )),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  lease_token uuid,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  -- Same pattern as the API error codes in contracts.ts (UPPER_SNAKE).
  last_error_code text check (last_error_code is null or (char_length(last_error_code) <= 64 and last_error_code ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$')),
  -- {pdfStored, pages, elements, chunks, embedded, total} (§5.4); validated by the application before it is written.
  progress jsonb not null default '{}' check (jsonb_typeof(progress) = 'object' and octet_length(progress::text) <= 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ingestion_jobs_lease_pair check ((lease_token is null) = (lease_expires_at is null)),
  -- Only a running job holds a lease.
  constraint ingestion_jobs_lease_status check (lease_token is null or status = 'running'),
  -- A resolved version must belong to the job's paper.
  constraint ingestion_jobs_version_fkey foreign key (paper_version_id, paper_id) references public.paper_versions(id, paper_id)
);
-- Duplicate submissions converge on one active job (§5.2).
create unique index ingestion_jobs_active_key on public.ingestion_jobs (pipeline_key) where status in ('queued', 'running');
-- Serves the sweep's due-job scan.
create index ingestion_jobs_due_idx on public.ingestion_jobs (next_attempt_at) where status in ('queued', 'running');

create table public.ingestion_job_requests (
  job_id uuid not null references public.ingestion_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint ingestion_job_requests_pkey primary key (job_id, user_id)
);
-- Serves per-account lookups and the cascade from auth.users.
create index ingestion_job_requests_user_idx on public.ingestion_job_requests (user_id, created_at desc);

alter table public.ingestion_jobs enable row level security;
alter table public.ingestion_job_requests enable row level security;
revoke all on public.ingestion_jobs from public, anon, authenticated;
revoke all on public.ingestion_job_requests from public, anon, authenticated;
grant select, insert, update, delete on public.ingestion_jobs to service_role;
grant select, insert, update, delete on public.ingestion_job_requests to service_role;

comment on table public.ingestion_jobs is 'T0043 shared ingestion jobs with leased, fenced steps (no user data); server-role access only.';
comment on table public.ingestion_job_requests is 'T0043 private: which accounts are waiting on a shared ingestion job; server-role access only.';

-- Returns the active job for the pipeline key, creating it on first use, and attaches the account to it privately.
-- Concurrent callers converge on one active job (created = true for exactly one of them). Attaching again is a no-op.
create function public.enqueue_ingestion_job(
  p_user_id uuid, p_paper_id uuid, p_pipeline_key text, p_requested_version integer default null,
  p_paper_version_id uuid default null, p_first_step text default 'resolve'
) returns table (job_id uuid, status text, step text, created boolean)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_job_id uuid;
  v_created boolean := false;
begin
  -- The loop covers an active job that finishes between our insert and our select; then a new job is created.
  for i in 1..3 loop
    insert into public.ingestion_jobs (paper_id, paper_version_id, requested_version, pipeline_key, step)
      values (p_paper_id, p_paper_version_id, p_requested_version, p_pipeline_key, p_first_step)
      on conflict (pipeline_key) where status in ('queued', 'running') do nothing
      returning id into v_job_id;
    if v_job_id is not null then
      v_created := true;
      exit;
    end if;
    select j.id into v_job_id from public.ingestion_jobs j
      where j.pipeline_key = p_pipeline_key and j.status in ('queued', 'running');
    exit when v_job_id is not null;
  end loop;
  if v_job_id is null then
    raise exception 'enqueue_ingestion_job: no active job for the pipeline key after 3 tries';
  end if;
  insert into public.ingestion_job_requests (job_id, user_id) values (v_job_id, p_user_id)
    on conflict on constraint ingestion_job_requests_pkey do nothing;
  return query select j.id, j.status, j.step, v_created from public.ingestion_jobs j where j.id = v_job_id;
end;
$$;

-- Takes the lease on the job's current step when the job is active, due and unleased (or its lease has expired),
-- and the step is one the caller can run. Returns the claimed job, or no row. Exactly one concurrent claimer wins:
-- the row is locked with skip locked, and the lease condition is checked on the locked row.
-- A stale lease whose step already used every attempt (the last worker crashed) makes the job dead instead.
create function public.claim_ingestion_step(p_job_id uuid, p_token uuid, p_lease_seconds integer, p_steps text[])
returns setof public.ingestion_jobs
language plpgsql security invoker set search_path = '' as $$
declare
  v_job public.ingestion_jobs;
begin
  if p_token is null or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'claim_ingestion_step: a token and a lease of 30 to 900 seconds are required';
  end if;
  select * into v_job from public.ingestion_jobs j
    where j.id = p_job_id
      and j.status in ('queued', 'running')
      and j.next_attempt_at <= now()
      and (j.lease_expires_at is null or j.lease_expires_at < now())
    for no key update skip locked;
  if not found then
    return;
  end if;
  if v_job.attempts >= v_job.max_attempts then
    update public.ingestion_jobs j
      set status = 'dead', lease_token = null, lease_expires_at = null, last_error_code = 'LEASE_EXPIRED', updated_at = now()
      where j.id = p_job_id;
    return;
  end if;
  if not (v_job.step = any (coalesce(p_steps, '{}'))) then
    return;
  end if;
  return query
    update public.ingestion_jobs j
      set status = 'running', lease_token = p_token, lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = j.attempts + 1, updated_at = now()
      where j.id = p_job_id
      returning j.*;
end;
$$;

-- Finishes the leased step when the token still matches (fencing). p_next_step = null means the pipeline is done
-- (succeeded); otherwise the job moves to that step, due now, with its attempts reset. Progress keys are merged into
-- the stored progress. p_paper_version_id, when given, records the resolved version. Returns no row for a stale token.
create function public.complete_ingestion_step(
  p_job_id uuid, p_token uuid, p_next_step text, p_progress jsonb default '{}', p_paper_version_id uuid default null
) returns setof public.ingestion_jobs
language sql security invoker set search_path = '' as $$
  update public.ingestion_jobs j
    set status = case when p_next_step is null then 'succeeded' else 'queued' end,
      step = coalesce(p_next_step, j.step),
      attempts = 0, lease_token = null, lease_expires_at = null, next_attempt_at = now(), last_error_code = null,
      progress = j.progress || coalesce(p_progress, '{}'),
      paper_version_id = coalesce(p_paper_version_id, j.paper_version_id),
      updated_at = now()
    where j.id = p_job_id and j.status = 'running' and j.lease_token = p_token
    returning j.*;
$$;

-- Records a failed attempt of the leased step when the token still matches (fencing). p_outcome:
--   retry  — back off for least(2^attempts × 30 s, 1 h), or until p_retry_at (capped at 1 day) when that is later,
--            for example a Retry-After header; dead once the step has used max_attempts;
--   failed — final, a known permanent condition (for example NOT_FOUND);
--   dead   — final, a bug or poison input.
-- Returns no row for a stale token.
create function public.fail_ingestion_step(
  p_job_id uuid, p_token uuid, p_outcome text, p_error_code text, p_retry_at timestamptz default null
) returns setof public.ingestion_jobs
language plpgsql security invoker set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('retry', 'failed', 'dead') then
    raise exception 'fail_ingestion_step: outcome must be retry, failed or dead';
  end if;
  return query
    update public.ingestion_jobs j
      set status = case
          when p_outcome = 'retry' and j.attempts < j.max_attempts then 'queued'
          when p_outcome = 'failed' then 'failed'
          else 'dead'
        end,
        next_attempt_at = case
          when p_outcome = 'retry' and j.attempts < j.max_attempts then greatest(
            now() + least(power(2, j.attempts) * interval '30 seconds', interval '1 hour'),
            -- least() ignores nulls, so a missing p_retry_at must not become the 1-day cap.
            case when p_retry_at is null then now() else least(p_retry_at, now() + interval '1 day') end
          )
          else j.next_attempt_at
        end,
        lease_token = null, lease_expires_at = null, last_error_code = p_error_code, updated_at = now()
      where j.id = p_job_id and j.status = 'running' and j.lease_token = p_token
      returning j.*;
end;
$$;

-- §9.5: a job as one account may see it. Returns no row unless the account is attached to the job.
create function public.get_ingestion_job_for_user(p_user_id uuid, p_job_id uuid)
returns setof public.ingestion_jobs
language sql stable security invoker set search_path = '' as $$
  select j.* from public.ingestion_jobs j
  join public.ingestion_job_requests r on r.job_id = j.id
  where r.user_id = p_user_id and j.id = p_job_id;
$$;

-- The sweep's work list: active jobs that are due and unleased, or whose lease expired, oldest due first.
create function public.list_due_ingestion_jobs(p_limit integer)
returns table (job_id uuid, step text, attempts integer, stale_lease boolean)
language sql stable security invoker set search_path = '' as $$
  select j.id, j.step, j.attempts, j.lease_expires_at is not null
  from public.ingestion_jobs j
  where j.status in ('queued', 'running')
    and j.next_attempt_at <= now()
    and (j.lease_expires_at is null or j.lease_expires_at < now())
  order by j.next_attempt_at, j.id
  limit least(greatest(p_limit, 1), 100);
$$;

revoke all on function public.enqueue_ingestion_job(uuid, uuid, text, integer, uuid, text) from public, anon, authenticated;
revoke all on function public.claim_ingestion_step(uuid, uuid, integer, text[]) from public, anon, authenticated;
revoke all on function public.complete_ingestion_step(uuid, uuid, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.fail_ingestion_step(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.get_ingestion_job_for_user(uuid, uuid) from public, anon, authenticated;
revoke all on function public.list_due_ingestion_jobs(integer) from public, anon, authenticated;
grant execute on function public.enqueue_ingestion_job(uuid, uuid, text, integer, uuid, text) to service_role;
grant execute on function public.claim_ingestion_step(uuid, uuid, integer, text[]) to service_role;
grant execute on function public.complete_ingestion_step(uuid, uuid, text, jsonb, uuid) to service_role;
grant execute on function public.fail_ingestion_step(uuid, uuid, text, text, timestamptz) to service_role;
grant execute on function public.get_ingestion_job_for_user(uuid, uuid) to service_role;
grant execute on function public.list_due_ingestion_jobs(integer) to service_role;
