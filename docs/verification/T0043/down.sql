-- T0043 down script: removes everything 20261117130000_ingestion_jobs.sql creates, in dependency order. Run only on
-- a disposable database unless the owner approves a production rollback. It deletes every ingestion job and every
-- account's job requests; shared paper rows (T0042) are kept. A production rollback normally means flag off and keep
-- the data (plan §9.6).

drop function if exists public.list_due_ingestion_jobs(integer);
drop function if exists public.get_ingestion_job_for_user(uuid, uuid);
drop function if exists public.fail_ingestion_step(uuid, uuid, text, text, timestamptz);
drop function if exists public.complete_ingestion_step(uuid, uuid, text, jsonb, uuid);
drop function if exists public.claim_ingestion_step(uuid, uuid, integer, text[]);
drop function if exists public.enqueue_ingestion_job(uuid, uuid, text, integer, uuid, text);

drop table if exists public.ingestion_job_requests;
drop table if exists public.ingestion_jobs;
