#!/bin/bash
# T0051 concurrency check for a DISPOSABLE database only. Connection comes from the standard PG* environment
# variables (for example PGHOST=localhost PGPORT=55451 PGUSER=postgres PGDATABASE=t0051).
# Each wave starts N service_role sessions that wait on one advisory lock, are released together, make one call and
# hold their transaction open for 0.5 s, so the callers overlap on uncommitted rows and row locks: a double-submitted
# question (one requestId), many questions at once in one conversation, one requestId sent to several conversations,
# and the end of one message racing with itself (cancel versus fail). "__I__" in a call is replaced by the session
# number (1..N).
set -euo pipefail
N="${N:-12}"
OUT="$(mktemp -d)"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
USER_A="a0510000-0000-4000-8000-0000000000cc"
CONV="(select id from public.conversations where user_id = '$USER_A' and title ="
REQ="c0510000-0000-4000-8000-000000000001"
REQ2="c0510000-0000-4000-8000-000000000002"
REQ3="c0510000-0000-4000-8000-000000000003"

wave() { # $1 = wave name; $2 = the SQL call (with __I__)
  local name="$1" call="$2"
  "${PSQL[@]}" -c "select pg_advisory_lock(51051)" -c "select pg_sleep(2)" -c "select pg_advisory_unlock(51051)" >/dev/null &
  sleep 0.5
  for i in $(seq 1 "$N"); do
    "${PSQL[@]}" >"$OUT/$name.$i" 2>&1 <<SQL &
set role service_role;
select pg_advisory_lock_shared(51051) \gset
select pg_advisory_unlock_shared(51051) \gset
begin;
${call//__I__/$i}
select pg_sleep(0.5) \gset
commit;
SQL
  done
  wait
  echo "-- $name: per-session results"
  for i in $(seq 1 "$N"); do echo "worker $i: $(tr '\n' ' ' <"$OUT/$name.$i")"; done
}

# Setup: user A, one shared version in A's library (no build is needed to claim), and N + 1 conversations.
"${PSQL[@]}" <<SQL
insert into auth.users (id) values ('$USER_A');
select id from public.get_or_create_paper_version('2611.51201', 1, 'T0051 concurrency', '["A"]', '', '{}', null, null, '{}') \gset
select 1 as added from public.add_library_item('$USER_A', :'id') \gset
set role service_role;
select count(*) from (select public.create_conversation('$USER_A', array[:'id'::uuid], 'T0051 concurrency ' || g) from generate_series(0, $N) g) x \gset
SQL

# 1. A double-submitted question: N sessions claim one requestId in one conversation. Exactly one creates it; every
#    session gets the same message.
wave same_request "select 'created=' || created || ' id=' || id || ' ordinal=' || ordinal from public.claim_message('$USER_A', $CONV 'T0051 concurrency 0'), '$REQ', 'ask', 'standard', 'q', 120);"
"${PSQL[@]}" -c "select 'same_request totals: rows=' || count(*) || ' ordinals=' || string_agg(ordinal::text, ',') from public.messages where user_id = '$USER_A' and request_id = '$REQ'"

# 2. Many questions at once in one conversation: N distinct requestIds. All are created with distinct ordinals 2..N+1
#    (the conversation row lock assigns them one at a time).
wave many_requests "select 'created=' || created || ' ordinal=' || ordinal from public.claim_message('$USER_A', $CONV 'T0051 concurrency 0'), gen_random_uuid(), 'ask', 'standard', 'q __I__', 120);"
"${PSQL[@]}" -c "select 'many_requests totals: rows=' || count(*) || ' distinct_ordinals=' || count(distinct ordinal) || ' min=' || min(ordinal) || ' max=' || max(ordinal) from public.messages where conversation_id = $CONV 'T0051 concurrency 0')"

# 3. One requestId sent to N different conversations at once: exactly one message exists; every session gets it (the
#    application refuses the ones whose conversation differs with 409 REQUEST_ID_REUSED).
wave across_conversations "select 'created=' || created || ' id=' || id from public.claim_message('$USER_A', $CONV 'T0051 concurrency __I__'), '$REQ2', 'ask', 'standard', 'q', 120);"
"${PSQL[@]}" -c "select 'across_conversations totals: rows=' || count(*) from public.messages where user_id = '$USER_A' and request_id = '$REQ2'"

# 4. The end of one pending message races with itself: half the sessions cancel it, half fail it. Exactly one wins.
"${PSQL[@]}" -c "set role service_role" -c "select 1 from public.claim_message('$USER_A', $CONV 'T0051 concurrency 0'), '$REQ3', 'ask', 'standard', 'q', 120)" >/dev/null
MSG="(select id from public.messages where user_id = '$USER_A' and request_id = '$REQ3')"
wave finish "select 'won=' || public.finish_message('$USER_A', $MSG, case when __I__ % 2 = 0 then 'cancelled' else 'failed' end, case when __I__ % 2 = 0 then 'CANCELLED' else 'ANSWER_UNAVAILABLE' end, __I__);"
"${PSQL[@]}" -c "select 'finish totals: status=' || status || ' code=' || error_code || ' pending=' || (lease_expires_at is not null) from public.messages where id = $MSG"

# Clean up (the user's conversations and messages cascade).
"${PSQL[@]}" <<SQL
delete from auth.users where id = '$USER_A';
delete from public.paper_versions where title = 'T0051 concurrency';
delete from public.papers where arxiv_id = '2611.51201';
SQL
"${PSQL[@]}" -c "select 'cleanup: conversations=' || (select count(*) from public.conversations) || ' messages=' || (select count(*) from public.messages)"
rm -rf "$OUT"
