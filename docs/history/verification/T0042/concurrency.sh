#!/bin/bash
# T0042 concurrency check for a DISPOSABLE database only. Connection comes from the standard PG* environment
# variables (for example PGHOST=localhost PGPORT=55432 PGUSER=postgres PGDATABASE=t0042).
# Each wave starts N service_role sessions that wait on one advisory lock, are released together, call a
# get-or-create function and hold their transaction open for 0.5 s, so the callers overlap on uncommitted rows.
set -euo pipefail
N="${N:-12}"
OUT="$(mktemp -d)"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
USER_ID="cccccccc-cccc-4ccc-8ccc-cccccccccccc"

wave() { # $1 = wave name, $2 = SQL to run in each session (may use :i for the worker number)
  "${PSQL[@]}" -c "select pg_advisory_lock(42042)" -c "select pg_sleep(2)" -c "select pg_advisory_unlock(42042)" >/dev/null &
  local gate=$!
  sleep 0.5
  for i in $(seq 1 "$N"); do
    "${PSQL[@]}" -v i="$i" >"$OUT/$1.$i" 2>&1 <<SQL &
set role service_role;
select pg_advisory_lock_shared(42042) \gset
select pg_advisory_unlock_shared(42042) \gset
begin;
$2
select pg_sleep(0.5) \gset
commit;
SQL
  done
  wait
  echo "-- $1: per-session results"
  cat "$OUT/$1".*
}

"${PSQL[@]}" -c "insert into auth.users (id, email) values ('$USER_ID', 'c@example.test') on conflict do nothing"

wave same_version "select id || ' created=' || created from public.get_or_create_paper_version('2611.07777', 2, 'Title from worker ' || :i, '[\"A\"]', '', '{}', null, null, '{}');"
wave new_paper_versions "select paper_id || ' v' || version || ' created=' || created from public.get_or_create_paper_version('2611.08888', :i, 'Version ' || :i, '[\"A\"]', '', '{}', null, null, '{}');"
wave same_library_item "select paper_version_id || ' created=' || created from public.add_library_item('$USER_ID', (select pv.id from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.07777' and pv.version = 2));"

echo "-- totals"
"${PSQL[@]}" <<SQL
select 'papers 2611.07777: ' || count(*) from public.papers where arxiv_id = '2611.07777';
select 'versions 2611.07777v2: ' || count(*) from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.07777' and pv.version = 2;
select 'stored title: ' || pv.title from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.07777';
select 'papers 2611.08888: ' || count(*) from public.papers where arxiv_id = '2611.08888';
select 'versions 2611.08888: ' || count(*) || ' distinct ' || count(distinct version) from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.08888';
select 'library items for test user: ' || count(*) from public.library_items where user_id = '$USER_ID';
-- Clean up the test rows.
delete from auth.users where id = '$USER_ID';
delete from public.paper_versions where paper_id in (select id from public.papers where arxiv_id in ('2611.07777', '2611.08888'));
delete from public.papers where arxiv_id in ('2611.07777', '2611.08888');
SQL
rm -rf "$OUT"
