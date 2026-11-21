#!/bin/bash
# T0048 concurrency check for a DISPOSABLE database only. Connection comes from the standard PG* environment
# variables (for example PGHOST=localhost PGPORT=55448 PGUSER=postgres PGDATABASE=t0048).
# Each wave starts N service_role sessions that wait on one advisory lock, are released together, make one call and
# hold their transaction open for 0.5 s, so the callers overlap on uncommitted rows and row locks (duplicate step runs
# after a lost lease, and concurrent publishers, §5.4).
set -euo pipefail
N="${N:-12}"
OUT="$(mktemp -d)"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
DIR="$(cd "$(dirname "$0")" && pwd)"
VERSION="(select id from public.paper_versions where title = 'T0048 concurrency')"
BUILD_OF="(select b.id from public.document_builds b where b.paper_version_id = $VERSION and b.builder_version ="
SET_OF="(select s.id from public.chunk_sets s join public.document_builds b on b.id = s.build_id where b.paper_version_id = $VERSION and b.builder_version ="
IV_OF="(select iv.id from public.index_versions iv join public.document_builds b on b.id = iv.build_id where b.paper_version_id = $VERSION and b.builder_version ="
VEC="(select jsonb_agg(0.036) from generate_series(1, 768))"
ITEMS_OF="(select jsonb_agg(jsonb_build_object('chunkId', c.id, 'embedding', $VEC)) from public.chunks c where c.level = 'child' and c.kind <> 'reference' and c.chunk_set_id ="

wave() { # $1 = wave name; $2.. = one SQL call per session, cycled
  local name="$1"; shift
  local calls=("$@")
  "${PSQL[@]}" -c "select pg_advisory_lock(48048)" -c "select pg_sleep(2)" -c "select pg_advisory_unlock(48048)" >/dev/null &
  sleep 0.5
  for i in $(seq 1 "$N"); do
    local call="${calls[$(( (i - 1) % ${#calls[@]} ))]}"
    "${PSQL[@]}" >"$OUT/$name.$i" 2>&1 <<SQL &
set role service_role;
select pg_advisory_lock_shared(48048) \gset
select pg_advisory_unlock_shared(48048) \gset
begin;
$call
select pg_sleep(0.5) \gset
commit;
SQL
  done
  wait
  echo "-- $name: per-session results"
  for i in $(seq 1 "$N"); do echo "worker $i: $(tr '\n' ' ' <"$OUT/$name.$i")"; done
}

# Setup: a version with a PDF source, three ready builds (doc-v1..v3) of T0047's small paper and their chunk sets.
"${PSQL[@]}" <<SQL
select id from public.get_or_create_paper_version('2611.48002', 1, 'T0048 concurrency', '["A"]', '', '{}', null, null, '{}') \gset
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values (:'id', 'pdf', repeat('ee', 32), 10, 'sha256/ee/' || repeat('ee', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.48002v1');
SQL
ELEMENTS="$(sed -n "s/^ELEMENTS='\(.*\)'$/\1/p" "$DIR/../T0047/concurrency.sh")"
CHUNKS="$(sed -n "s/^CHUNKS='\(.*\)'$/\1/p" "$DIR/../T0047/concurrency.sh")"
for builder in doc-v1 doc-v2 doc-v3; do
  "${PSQL[@]}" >/dev/null <<SQL
select build_id from public.insert_document_build($VERSION, (select sf.id from public.source_files sf where sf.paper_version_id = $VERSION),
  '$builder', 'pdfjs-6.4.299/pt-v1', '{"pageCount": 1, "warnings": []}',
  '[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "x", "lineBoxes": []}]', '$ELEMENTS') \gset
select chunk_set_id from public.insert_chunk_set(:'build_id', 'chunk-v1', '{}', '$CHUNKS') \gset
SQL
done

# 1. N sessions ensure the index version of one fresh chunk set at once: exactly one creates it.
wave ensure "select 'created=' || created || ' status=' || status from public.ensure_index_version($SET_OF 'doc-v1'), 'gemini-embedding-2@768');"
"${PSQL[@]}" -c "select 'ensure totals: index_versions=' || count(*) from public.index_versions where chunk_set_id = $SET_OF 'doc-v1')"

# 2. N sessions store the same batch (a duplicate embed run): every row is stored once.
wave embed "select 'inserted=' || inserted || ' missing=' || missing from public.insert_chunk_embeddings($IV_OF 'doc-v1'), $ITEMS_OF $SET_OF 'doc-v1')));"
"${PSQL[@]}" -c "select 'embed totals: embeddings=' || count(*) from public.chunk_embeddings ce join public.chunks c on c.id = ce.chunk_id where c.chunk_set_id = $SET_OF 'doc-v1')"

# 3. N sessions validate it at once: all see it complete; it is validating once.
wave validate "select 'status=' || status || ' problems=' || problem_count from public.validate_index_version($IV_OF 'doc-v1'));"

# 4. N sessions publish it at once (duplicate publish runs, expected = null): exactly one publishes.
wave publish "select 'state=' || state from public.publish_index_version($IV_OF 'doc-v1'), null);"
"${PSQL[@]}" -c "select 'publish totals: active=' || (pv.active_index_version_id = $IV_OF 'doc-v1')) || ' ready=' || (select count(*) from public.index_versions iv where iv.paper_version_id = pv.id and iv.status = 'ready') from public.paper_versions pv where pv.id = $VERSION"

# 5. Two new versions (doc-v2, doc-v3) are complete and validated; N sessions, half for each, publish over doc-v1 at
#    once with expected = doc-v1 (compare-and-set): exactly one publishes, its duplicates are already_active, the other
#    version's publishers see conflict; doc-v1 is retired once.
for builder in doc-v2 doc-v3; do
  "${PSQL[@]}" >/dev/null <<SQL
set role service_role;
select index_version_id from public.ensure_index_version($SET_OF '$builder'), 'gemini-embedding-2@768') \gset
select inserted from public.insert_chunk_embeddings(:'index_version_id', $ITEMS_OF $SET_OF '$builder'))) \gset
select status from public.validate_index_version(:'index_version_id') \gset
SQL
done
wave race \
  "select 'doc-v2 state=' || state from public.publish_index_version($IV_OF 'doc-v2'), $IV_OF 'doc-v1'));" \
  "select 'doc-v3 state=' || state from public.publish_index_version($IV_OF 'doc-v3'), $IV_OF 'doc-v1'));"
"${PSQL[@]}" -c "select 'race totals: ' || string_agg(b.builder_version || '=' || iv.status, ' ' order by b.builder_version)
    || ' active=' || (select b2.builder_version from public.paper_versions pv join public.index_versions a on a.id = pv.active_index_version_id join public.document_builds b2 on b2.id = a.build_id where pv.id = $VERSION)
    || ' active_build_matches=' || (select pv.active_build_id = a.build_id from public.paper_versions pv join public.index_versions a on a.id = pv.active_index_version_id where pv.id = $VERSION)
  from public.index_versions iv join public.document_builds b on b.id = iv.build_id where iv.paper_version_id = $VERSION"

# 6. N sessions reserve 10 embedding items each in one minute with a limit of 50: exactly 5 reserve. Waits for the
#    start of a minute first so the wave does not straddle two.
while [ "$(date +%S | sed 's/^0//')" -gt 45 ]; do sleep 1; done
"${PSQL[@]}" -c "delete from public.ai_usage_windows where window_kind like 'embed_%'"
wave reserve "select 'answer=' || public.reserve_embedding_usage(10, 50, 100000);"
"${PSQL[@]}" -c "select 'reserve totals: embed_minute=' || coalesce(sum(request_count), 0) from public.ai_usage_windows where window_kind = 'embed_minute'"

# Clean up the test rows (KEEP=1 keeps them, for testing down.sql with published data). Embeddings go with their
# chunks (the cascade finds no chunk, so the guard allows it).
[ "${KEEP:-0}" = 1 ] && { rm -rf "$OUT"; exit 0; }
"${PSQL[@]}" <<SQL
update public.paper_versions set active_index_version_id = null, active_build_id = null where id = $VERSION;
delete from public.index_versions where paper_version_id = $VERSION;
delete from public.chunk_sets s using public.document_builds b where b.id = s.build_id and b.paper_version_id = $VERSION;
delete from public.document_builds where paper_version_id = $VERSION;
delete from public.source_files where paper_version_id = $VERSION;
delete from public.paper_versions where title = 'T0048 concurrency';
delete from public.papers where arxiv_id = '2611.48002';
delete from public.ai_usage_windows where window_kind like 'embed_%';
SQL
rm -rf "$OUT"
