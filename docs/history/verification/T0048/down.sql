-- T0048 down script: removes everything 20261118140000_embeddings_index.sql creates and restores what it changed, in
-- dependency order. Run only on a disposable database unless the owner approves a production rollback. It deletes
-- every index version and chunk embedding, clears the paper versions' active pointers (and sets published versions
-- back to 'pending', since publish is what made them 'ready'), deletes the embedding usage windows, and drops the
-- vector extension. Builds retired by a publish are set back to 'ready'; chunk sets retired by a publish stay
-- 'retired' (T0047's guard allows no way back). Run it before T0047's down script. A production rollback normally
-- means flag off and keep the data (plan §9.6).

-- F039: the T0043 fail_ingestion_step (no defer). Deferred jobs are already queued, so nothing else changes.
create or replace function public.fail_ingestion_step(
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

drop function if exists public.reserve_embedding_usage(integer, integer, integer);
delete from public.ai_usage_windows where window_kind in ('embed_minute', 'embed_day');
alter table public.ai_usage_windows drop constraint ai_usage_windows_window_kind_check;
alter table public.ai_usage_windows add constraint ai_usage_windows_window_kind_check
  check (window_kind in ('account_minute', 'account_day', 'project_minute', 'project_day'));

update public.document_builds b set status = 'ready'
  where b.status = 'retired' and exists (select 1 from public.index_versions iv where iv.build_id = b.id and iv.status = 'retired');
update public.paper_versions set status = 'pending' where active_index_version_id is not null and status = 'ready';
update public.paper_versions set active_index_version_id = null, active_build_id = null where active_index_version_id is not null;
alter table public.paper_versions drop constraint if exists paper_versions_active_pair;
alter table public.paper_versions drop constraint if exists paper_versions_active_index_fkey;

drop function if exists public.publish_index_version(uuid, uuid);
drop function if exists public.validate_index_version(uuid);
drop function if exists public.insert_chunk_embeddings(uuid, jsonb);
drop function if exists public.list_missing_chunk_embeddings(uuid, integer);
drop function if exists public.ensure_index_version(uuid, text);

drop table if exists public.chunk_embeddings;
drop table if exists public.index_versions;
drop function if exists public.chunk_embeddings_guard();
drop function if exists public.index_versions_guard();
drop function if exists public.index_version_problems(uuid);
drop table if exists public.embedding_spaces;
alter table public.chunk_sets drop constraint if exists chunk_sets_id_build_key;

drop extension if exists vector;
