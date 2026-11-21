-- T0043 verification SQL (read-only). Run as the database owner after applying 20261117130000_ingestion_jobs.sql.
-- Each query names its expected result.

-- 1. RLS is enabled on both new tables. Expect 2 rows, all rls = true.
select c.relname, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('ingestion_jobs', 'ingestion_job_requests')
order by c.relname;

-- 2. Browser roles hold no table privilege, directly or through PUBLIC. Expect 0 rows.
select t.relname, r.rolname, p.privilege
from (values ('ingestion_jobs'), ('ingestion_job_requests')) as t(relname)
cross join (values ('anon'), ('authenticated')) as r(rolname)
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(privilege)
where has_table_privilege(r.rolname, 'public.' || t.relname, p.privilege);

-- 3. service_role holds select/insert/update/delete on both tables. Expect 8 rows, all granted = true.
select t.relname, p.privilege, has_table_privilege('service_role', 'public.' || t.relname, p.privilege) as granted
from (values ('ingestion_jobs'), ('ingestion_job_requests')) as t(relname)
cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(privilege)
order by 1, 2;

-- 4. No row policies exist on the new tables (access is server-role only). Expect 0 rows.
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename in ('ingestion_jobs', 'ingestion_job_requests');

-- 5. Functions: security invoker, empty search_path, executable by service_role only. Expect 6 rows with
--    security_definer = false, config = {search_path=""}, anon = false, authenticated = false, service_role = true.
select p.proname, p.prosecdef as security_definer, p.proconfig as config,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('enqueue_ingestion_job', 'claim_ingestion_step', 'complete_ingestion_step', 'fail_ingestion_step',
    'get_ingestion_job_for_user', 'list_due_ingestion_jobs')
order by p.proname;

-- 6. Keys, checks and foreign keys. Expect: primary keys ingestion_jobs_pkey (id) and ingestion_job_requests_pkey
--    (job_id, user_id); ingestion_jobs_paper_id_fkey → papers(id); ingestion_jobs_version_fkey (paper_version_id,
--    paper_id) → paper_versions(id, paper_id); ingestion_job_requests_job_id_fkey → ingestion_jobs(id) on delete
--    cascade; ingestion_job_requests_user_id_fkey → auth.users(id) on delete cascade; the lease checks
--    ingestion_jobs_lease_pair and ingestion_jobs_lease_status; and column checks on pipeline_key, status, step,
--    attempts, max_attempts, requested_version, last_error_code and progress.
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.ingestion_jobs'::regclass, 'public.ingestion_job_requests'::regclass)
  and contype in ('p', 'u', 'f', 'c')
order by 1, 2;

-- 7. Indexes. Expect ingestion_jobs_active_key (unique, pipeline_key, where status in queued/running),
--    ingestion_jobs_due_idx (next_attempt_at, same predicate) and ingestion_job_requests_user_idx (user_id, created_at
--    desc), plus the two primary-key indexes.
select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('ingestion_jobs', 'ingestion_job_requests')
order by 1, 2;
