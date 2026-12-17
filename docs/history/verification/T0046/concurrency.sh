#!/bin/bash
# T0046 concurrency check for a DISPOSABLE database only. Connection comes from the standard PG* environment
# variables (for example PGHOST=localhost PGPORT=55446 PGUSER=postgres PGDATABASE=t0046).
# Each wave starts N service_role sessions that wait on one advisory lock, are released together, call
# insert_document_build for the same (version, builder version, PDF source) and hold their transaction open for 0.5 s,
# so the callers overlap on uncommitted rows and row locks (a lost lease running build_pdf twice, §5.4).
set -euo pipefail
N="${N:-12}"
OUT="$(mktemp -d)"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
PAGES='[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "Hello world\n", "lineBoxes": [[0, 11, 72, 690, 130, 702]]}]'
ELEMENTS='[{"id": "el_000000", "ordinal": 0, "kind": "paragraph", "sectionPath": [], "text": "Hello world", "pdfSpans": [{"page": 1, "start": 0, "end": 11}], "boxes": [{"page": 1, "x0": 72, "y0": 690, "x1": 130, "y1": 702}], "location": {"status": "exact", "confidence": 1}, "source": "pdf"}]'
CALL="select build_id || ' status=' || status || ' created=' || created from public.insert_document_build(
  (select id from public.paper_versions where title = 'T0046 concurrency'),
  (select sf.id from public.source_files sf join public.paper_versions pv on pv.id = sf.paper_version_id where pv.title = 'T0046 concurrency' and sf.kind = 'pdf'),
  'doc-v1', 'pdfjs-6.4.299/pt-v1', '{\"pageCount\": 1, \"warnings\": []}', '$PAGES', '$ELEMENTS');"

wave() { # $1 = wave name
  "${PSQL[@]}" -c "select pg_advisory_lock(46046)" -c "select pg_sleep(2)" -c "select pg_advisory_unlock(46046)" >/dev/null &
  sleep 0.5
  for i in $(seq 1 "$N"); do
    "${PSQL[@]}" >"$OUT/$1.$i" 2>&1 <<SQL &
set role service_role;
select pg_advisory_lock_shared(46046) \gset
select pg_advisory_unlock_shared(46046) \gset
begin;
$CALL
select pg_sleep(0.5) \gset
commit;
SQL
  done
  wait
  echo "-- $1: per-session results"
  for i in $(seq 1 "$N"); do echo "worker $i: $(cat "$OUT/$1.$i")"; done
  "${PSQL[@]}" -c "select '$1 totals: builds=' || (select count(*) from public.document_builds b join public.paper_versions pv on pv.id = b.paper_version_id where pv.title = 'T0046 concurrency')
    || ' pages=' || (select count(*) from public.document_pages p join public.document_builds b on b.id = p.build_id join public.paper_versions pv on pv.id = b.paper_version_id where pv.title = 'T0046 concurrency')
    || ' elements=' || (select count(*) from public.document_elements e join public.document_builds b on b.id = e.build_id join public.paper_versions pv on pv.id = b.paper_version_id where pv.title = 'T0046 concurrency')"
}

# Setup: a version with a PDF source.
"${PSQL[@]}" <<SQL
select id from public.get_or_create_paper_version('2611.46002', 1, 'T0046 concurrency', '["A"]', '', '{}', null, null, '{}') \gset
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values (:'id', 'pdf', repeat('aa', 32), 10, 'sha256/aa/' || repeat('aa', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.46002v1');
SQL

# 1. N workers store the same new build at once: exactly one creates it; the others return it (created = false).
wave fresh

# 2. The stored build is left 'building' (a crashed multi-step build): N workers race to rebuild it. One deletes and
#    recreates it; the others return the new build. One build remains, with one page and one element.
"${PSQL[@]}" -c "update public.document_builds b set status = 'building' from public.paper_versions pv where pv.id = b.paper_version_id and pv.title = 'T0046 concurrency'"
wave rebuild

# Clean up the test rows.
"${PSQL[@]}" <<SQL
delete from public.document_builds b using public.paper_versions pv where pv.id = b.paper_version_id and pv.title = 'T0046 concurrency';
delete from public.source_files sf using public.paper_versions pv where pv.id = sf.paper_version_id and pv.title = 'T0046 concurrency';
delete from public.paper_versions where title = 'T0046 concurrency';
delete from public.papers where arxiv_id = '2611.46002';
SQL
rm -rf "$OUT"
