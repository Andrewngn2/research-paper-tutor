#!/bin/bash
# T0043 concurrency check for a DISPOSABLE database only. Connection comes from the standard PG* environment
# variables (for example PGHOST=localhost PGPORT=55443 PGUSER=postgres PGDATABASE=t0043).
# Each wave starts N service_role sessions that wait on one advisory lock, are released together, run one statement
# and hold their transaction open for 0.5 s, so the callers overlap on uncommitted rows and row locks.
set -euo pipefail
N="${N:-12}"
OUT="$(mktemp -d)"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
KEY="2611.20001|v1|doc-v1|chunk-v1|concurrency"

wave() { # $1 = wave name, $2 = SQL to run in each session (may use :i for the worker number)
  "${PSQL[@]}" -c "select pg_advisory_lock(43043)" -c "select pg_sleep(2)" -c "select pg_advisory_unlock(43043)" >/dev/null &
  sleep 0.5
  for i in $(seq 1 "$N"); do
    "${PSQL[@]}" -v i="$i" >"$OUT/$1.$i" 2>&1 <<SQL &
set role service_role;
select pg_advisory_lock_shared(43043) \gset
select pg_advisory_unlock_shared(43043) \gset
begin;
$2
select pg_sleep(0.5) \gset
commit;
SQL
  done
  wait
  echo "-- $1: per-session results (an empty line is a session that got no row)"
  for i in $(seq 1 "$N"); do echo "worker $i: $(cat "$OUT/$1.$i")"; done
}

# Setup: N test accounts and one shared paper.
"${PSQL[@]}" <<SQL
insert into auth.users (id, email)
  select ('dddddddd-dddd-4ddd-8ddd-' || lpad(i::text, 12, '0'))::uuid, 'w' || i || '@example.test' from generate_series(1, $N) i
  on conflict do nothing;
select public.get_or_create_paper('2611.20001') \gset
SQL

# 1. N different accounts submit the same pipeline key at once: one job is created and every account is attached.
wave same_enqueue "select job_id || ' created=' || created from public.enqueue_ingestion_job(('dddddddd-dddd-4ddd-8ddd-' || lpad(:i::text, 12, '0'))::uuid, public.get_or_create_paper('2611.20001'), '$KEY');"

# 2. N workers claim the same due job at once: exactly one gets the lease.
wave same_claim "select 'claimed attempts=' || attempts from public.claim_ingestion_step((select id from public.ingestion_jobs where pipeline_key = '$KEY'), gen_random_uuid(), 60, array['resolve']);"
"${PSQL[@]}" -c "select 'after wave 2: status=' || status || ' attempts=' || attempts from public.ingestion_jobs where pipeline_key = '$KEY'"

# 3. The winner crashed: its lease expires, and N workers race to resume. Exactly one re-claims the step.
"${PSQL[@]}" -c "update public.ingestion_jobs set lease_expires_at = now() - interval '1 second' where pipeline_key = '$KEY'"
wave stale_reclaim "select 'reclaimed attempts=' || attempts from public.claim_ingestion_step((select id from public.ingestion_jobs where pipeline_key = '$KEY'), gen_random_uuid(), 60, array['resolve']);"

echo "-- totals"
"${PSQL[@]}" <<SQL
select 'jobs for key: ' || count(*) from public.ingestion_jobs where pipeline_key = '$KEY';
select 'requests for job: ' || count(*) from public.ingestion_job_requests r join public.ingestion_jobs j on j.id = r.job_id where j.pipeline_key = '$KEY';
select 'final: status=' || status || ' attempts=' || attempts || ' leased=' || (lease_token is not null) from public.ingestion_jobs where pipeline_key = '$KEY';
-- Clean up the test rows.
delete from public.ingestion_jobs where pipeline_key = '$KEY';
delete from auth.users where email like 'w%@example.test';
delete from public.papers where arxiv_id = '2611.20001';
SQL
rm -rf "$OUT"
