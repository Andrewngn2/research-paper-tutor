#!/usr/bin/env bash
# T0044 race check for a DISPOSABLE database: a "latest" job re-keys itself to its resolved v1 key while N other
# sessions submit v1 explicitly at the same moment. Whatever the interleaving, exactly one active v1 job must exist:
# either the re-key won (every explicit submission joined the latest job) or an explicit job won (the re-key got
# unique_violation and the resolve step would merge). Uses PGHOST/PGPORT/PGUSER/PGDATABASE. Cleans up after itself.
set -euo pipefail
N="${N:-12}"
KEY_LATEST='2611.29999|latest|doc-v1|chunk-v1|gemini-embedding-2@768'
KEY_V1='2611.29999|v1|doc-v1|chunk-v1|gemini-embedding-2@768'
q() { psql -X -At -v ON_ERROR_STOP=1 -c "$1"; }

cleanup() {
  q "delete from public.ingestion_jobs where paper_id in (select id from public.papers where arxiv_id = '2611.29999');
     delete from public.papers where arxiv_id = '2611.29999';
     delete from auth.users where email like 't0044-race-%@example.test';" >/dev/null
}
trap cleanup EXIT
cleanup

q "insert into auth.users (id, email) select gen_random_uuid(), 't0044-race-' || i || '@example.test' from generate_series(0, $N) i;" >/dev/null
PAPER=$(q "select public.get_or_create_paper('2611.29999');")
LATEST=$(q "select job_id from public.enqueue_ingestion_job((select id from auth.users where email = 't0044-race-0@example.test'), '$PAPER', '$KEY_LATEST');")
TOKEN=$(q "select gen_random_uuid();")
q "select 1 from public.claim_ingestion_step('$LATEST', '$TOKEN', 60, array['resolve']);" >/dev/null

out=$(mktemp -d)
psql -X -At -c "select pg_sleep(0.2); update public.ingestion_jobs set pipeline_key = '$KEY_V1' where id = '$LATEST' and status = 'running' and lease_token = '$TOKEN' returning 'rekeyed';" \
  >"$out/rekey" 2>&1 &
for i in $(seq 1 "$N"); do
  psql -X -At -c "select pg_sleep(0.2); select job_id from public.enqueue_ingestion_job((select id from auth.users where email = 't0044-race-$i@example.test'), '$PAPER', '$KEY_V1', 1);" \
    >"$out/enqueue-$i" 2>&1 &
done
wait

active=$(q "select count(*) from public.ingestion_jobs where pipeline_key = '$KEY_V1' and status in ('queued', 'running');")
ids=$(cat "$out"/enqueue-* | grep -E '^[0-9a-f-]{36}$' | sort -u | wc -l | tr -d ' ')
if grep -q rekeyed "$out/rekey"; then winner=rekey; else winner=explicit; grep -q 'duplicate key value' "$out/rekey"; fi
echo "winner=$winner active_v1_jobs=$active distinct_job_ids_returned=$ids"
[ "$active" = 1 ] && [ "$ids" = 1 ] || { echo FAIL; exit 1; }
if [ "$winner" = rekey ]; then
  [ "$(cat "$out"/enqueue-* | grep -E '^[0-9a-f-]{36}$' | sort -u)" = "$LATEST" ] || { echo "FAIL explicit submissions did not join the re-keyed job"; exit 1; }
fi
echo PASS
rm -rf "$out"
