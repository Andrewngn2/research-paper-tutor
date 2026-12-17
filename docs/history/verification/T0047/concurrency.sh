#!/bin/bash
# T0047 concurrency check for a DISPOSABLE database only. Connection comes from the standard PG* environment
# variables (for example PGHOST=localhost PGPORT=55447 PGUSER=postgres PGDATABASE=t0047).
# Each wave starts N service_role sessions that wait on one advisory lock, are released together, call
# insert_chunk_set for the same (build, chunker version) and hold their transaction open for 0.5 s, so the callers
# overlap on uncommitted rows and row locks (a lost lease running the chunk step twice, §5.4).
set -euo pipefail
N="${N:-12}"
OUT="$(mktemp -d)"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
ELEMENTS='[{"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "1 Introduction", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}, {"id": "el_000001", "ordinal": 1, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "We study 𝑡 here. The loss is", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}, {"id": "el_000002", "ordinal": 2, "kind": "equation", "sectionPath": ["el_000000"], "text": "L = 𝑡 + 1 (1)", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}, {"id": "el_000003", "ordinal": 3, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "Self-\nattention uses atten-\ntion weights.", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}, {"id": "el_000004", "ordinal": 4, "kind": "heading", "sectionPath": [], "text": "References", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}, {"id": "el_000005", "ordinal": 5, "kind": "reference_entry", "sectionPath": ["el_000004"], "text": "[1] A. Author, A paper on ResNet-50 (2020).", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}]'
CHUNKS='[{"level": "parent", "ordinal": 0, "parentOrdinal": null, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "We study 𝑡 here. The loss is\n\nL = 𝑡 + 1 (1)\n\nSelf-\nattention uses atten-\ntion weights.", "tokenEstimate": 22, "pieces": [{"elementId": "el_000001", "elementStart": 0, "elementEnd": 29, "chunkStart": 0, "chunkEnd": 29}, {"elementId": "el_000002", "elementStart": 0, "elementEnd": 14, "chunkStart": 31, "chunkEnd": 45}, {"elementId": "el_000003", "elementStart": 0, "elementEnd": 41, "chunkStart": 47, "chunkEnd": 88}]}, {"level": "child", "ordinal": 0, "parentOrdinal": 0, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "We study 𝑡 here.\n\nSelf-\nattention uses atten-\ntion weights.", "tokenEstimate": 15, "pieces": [{"elementId": "el_000001", "elementStart": 0, "elementEnd": 17, "chunkStart": 0, "chunkEnd": 17}, {"elementId": "el_000003", "elementStart": 0, "elementEnd": 41, "chunkStart": 19, "chunkEnd": 60}]}, {"level": "child", "ordinal": 1, "parentOrdinal": 0, "kind": "equation", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "The loss is\n\nL = 𝑡 + 1 (1)", "tokenEstimate": 7, "pieces": [{"elementId": "el_000001", "elementStart": 18, "elementEnd": 29, "chunkStart": 0, "chunkEnd": 11}, {"elementId": "el_000002", "elementStart": 0, "elementEnd": 14, "chunkStart": 13, "chunkEnd": 27}]}, {"level": "child", "ordinal": 2, "parentOrdinal": null, "kind": "reference", "sectionPath": ["el_000004"], "contextHeader": "T › References", "text": "[1] A. Author, A paper on ResNet-50 (2020).", "tokenEstimate": 11, "pieces": [{"elementId": "el_000005", "elementStart": 0, "elementEnd": 43, "chunkStart": 0, "chunkEnd": 43}]}]'
BUILD="(select b.id from public.document_builds b join public.paper_versions pv on pv.id = b.paper_version_id where pv.title = 'T0047 concurrency')"
CALL="select chunk_set_id || ' status=' || status || ' created=' || created || ' chunks=' || chunk_count from public.insert_chunk_set($BUILD, 'chunk-v1', '{}', '$CHUNKS');"

wave() { # $1 = wave name
  "${PSQL[@]}" -c "select pg_advisory_lock(47047)" -c "select pg_sleep(2)" -c "select pg_advisory_unlock(47047)" >/dev/null &
  sleep 0.5
  for i in $(seq 1 "$N"); do
    "${PSQL[@]}" >"$OUT/$1.$i" 2>&1 <<SQL &
set role service_role;
select pg_advisory_lock_shared(47047) \gset
select pg_advisory_unlock_shared(47047) \gset
begin;
$CALL
select pg_sleep(0.5) \gset
commit;
SQL
  done
  wait
  echo "-- $1: per-session results"
  for i in $(seq 1 "$N"); do echo "worker $i: $(cat "$OUT/$1.$i")"; done
  "${PSQL[@]}" -c "select '$1 totals: sets=' || (select count(*) from public.chunk_sets where build_id = $BUILD)
    || ' ready=' || (select count(*) from public.chunk_sets where build_id = $BUILD and status = 'ready')
    || ' chunks=' || (select count(*) from public.chunks c join public.chunk_sets s on s.id = c.chunk_set_id where s.build_id = $BUILD)
    || ' provenance=' || (select count(*) from public.chunk_elements where build_id = $BUILD)"
}

# Setup: a version with a PDF source and a ready build.
"${PSQL[@]}" <<SQL
select id from public.get_or_create_paper_version('2611.47002', 1, 'T0047 concurrency', '["A"]', '', '{}', null, null, '{}') \gset
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
  values (:'id', 'pdf', repeat('aa', 32), 10, 'sha256/aa/' || repeat('aa', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.47002v1');
select build_id from public.insert_document_build(:'id', (select sf.id from public.source_files sf where sf.paper_version_id = :'id'),
  'doc-v1', 'pdfjs-6.4.299/pt-v1', '{"pageCount": 1, "warnings": []}',
  '[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "x", "lineBoxes": []}]', '$ELEMENTS') \gset
SQL

# 1. N workers store the same new chunk set at once: exactly one creates it; the others return it (created = false).
wave fresh

# 2. The stored set is a leftover 'building' set (a crashed run; written directly, since a ready set cannot go back):
#    N workers race to replace it. One deletes and recreates it; the others return the new set.
"${PSQL[@]}" -c "delete from public.chunk_sets where build_id = $BUILD" \
  -c "insert into public.chunk_sets (build_id, chunker_version, status) values ($BUILD, 'chunk-v1', 'building')"
wave rebuild

# Clean up the test rows.
"${PSQL[@]}" <<SQL
delete from public.chunk_sets where build_id = $BUILD;
delete from public.document_builds b using public.paper_versions pv where pv.id = b.paper_version_id and pv.title = 'T0047 concurrency';
delete from public.source_files sf using public.paper_versions pv where pv.id = sf.paper_version_id and pv.title = 'T0047 concurrency';
delete from public.paper_versions where title = 'T0047 concurrency';
delete from public.papers where arxiv_id = '2611.47002';
SQL
rm -rf "$OUT"
