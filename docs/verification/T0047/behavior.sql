-- T0047 behavior checks for a DISPOSABLE database only: it creates a shared paper, a source, document builds and
-- chunk sets. Run as the database owner after the migration. Statements run as service_role, the role the server
-- uses. Every check prints "PASS <name>" or raises an exception that stops the script. Everything runs in one
-- transaction that is rolled back at the end.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.expect(ok boolean, name text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL %', name; end if;
  raise notice 'PASS %', name;
end $$;

-- Runs a statement that must fail with the given SQLSTATE; anything it wrote is rolled back with its subtransaction.
create function pg_temp.fails(statement text, state text, name text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then raise exception 'FAIL % (got % %)', name, sqlstate, sqlerrm; end if;
    raise notice 'PASS % (%: %)', name, sqlstate, sqlerrm;
    return;
  end;
  raise exception 'FAIL % (accepted)', name;
end $$;

-- 0. Control: the API roles would receive new public tables by default, so the migration's revokes matter.
create table public.t0047_default_privilege_probe (x int);
select pg_temp.expect(has_table_privilege('anon', 'public.t0047_default_privilege_probe', 'select'), 'default privileges grant new tables to anon (control)');
drop table public.t0047_default_privilege_probe;

-- 1. Browser roles cannot read, write or call anything new.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select count(*) from public.chunk_sets', 'select count(*) from public.chunks', 'select count(*) from public.chunk_elements',
      'select * from public.insert_chunk_set(gen_random_uuid(), ''chunk-v1'', ''{}'', ''[]'')',
      'select * from public.chunk_set_provenance_problems(gen_random_uuid())',
      'select public.utf16_length(''x'')', 'select public.utf16_slice(''x'', 0, 1)'
    ] loop
      begin
        execute format('set local role %I', r);
        execute stmt;
        raise exception 'FAIL % could run: %', r, stmt;
      exception when insufficient_privilege then
        null;
      end;
      reset role;
    end loop;
  end loop;
  raise notice 'PASS anon and authenticated get insufficient_privilege on 3 tables and 4 functions';
end $$;

create temp table t (name text primary key, id uuid);
create temp table j (name text primary key, value jsonb);
grant all on t, j to service_role;
set local role service_role;

-- 2. UTF-16 helpers: JavaScript's length and slice, with 𝑡 (U+1D461) as two units.
select pg_temp.expect(public.utf16_length('a𝑡b') = 4 and public.utf16_length('abc') = 3 and public.utf16_length('') = 0, 'utf16_length counts an astral character as two units');
select pg_temp.expect(public.utf16_slice('a𝑡b𝑥c', 1, 3) = '𝑡' and public.utf16_slice('a𝑡b𝑥c', 3, 4) = 'b'
  and public.utf16_slice('a𝑡b𝑥c', 4, 7) = '𝑥c' and public.utf16_slice('abc', 1, 3) = 'bc' and public.utf16_slice('𝑡𝑡x', 4, 5) = 'x',
  'utf16_slice equals JavaScript text.slice(start, end)');

-- A version, its PDF, a ready build with the elements below, and a second ready build of the same elements.
insert into t select 'v1', id from public.get_or_create_paper_version('2611.47001', 1, 'Paper', '["A"]', '', '{}', null, null, '{}');
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url) values
  ((select id from t where name = 'v1'), 'pdf', repeat('ab', 32), 1000, 'sha256/ab/' || repeat('ab', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.47001v1');
insert into t select 'pdf1', id from public.source_files where paper_version_id = (select id from t where name = 'v1');
insert into j values
  ('pages', '[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "x", "lineBoxes": []}]'),
  ('quality', '{"pageCount": 1, "warnings": []}'),
  -- The elements of a small paper. Offsets in chunks are UTF-16 units: "𝑡" is two.
  ('elements', $json$[
    {"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "1 Introduction", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000001", "ordinal": 1, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "We study 𝑡 here. The loss is", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000002", "ordinal": 2, "kind": "equation", "sectionPath": ["el_000000"], "text": "L = 𝑡 + 1 (1)", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000003", "ordinal": 3, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "Self-\nattention uses atten-\ntion weights.", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000004", "ordinal": 4, "kind": "heading", "sectionPath": [], "text": "References", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000005", "ordinal": 5, "kind": "reference_entry", "sectionPath": ["el_000004"], "text": "[1] A. Author, A paper on ResNet-50 (2020).", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}
  ]$json$),
  -- chunkDocument({ title: "T", elements }) for those elements, as chunk-store.ts sends it: parents, then children.
  ('chunks', $json$[
    {"level":"parent","ordinal":0,"parentOrdinal":null,"kind":"text","sectionPath":["el_000000"],"contextHeader":"T › 1 Introduction","text":"We study 𝑡 here. The loss is\n\nL = 𝑡 + 1 (1)\n\nSelf-\nattention uses atten-\ntion weights.","tokenEstimate":22,"pieces":[{"elementId":"el_000001","elementStart":0,"elementEnd":29,"chunkStart":0,"chunkEnd":29},{"elementId":"el_000002","elementStart":0,"elementEnd":14,"chunkStart":31,"chunkEnd":45},{"elementId":"el_000003","elementStart":0,"elementEnd":41,"chunkStart":47,"chunkEnd":88}]},
    {"level":"child","ordinal":0,"parentOrdinal":0,"kind":"text","sectionPath":["el_000000"],"contextHeader":"T › 1 Introduction","text":"We study 𝑡 here.\n\nSelf-\nattention uses atten-\ntion weights.","tokenEstimate":15,"pieces":[{"elementId":"el_000001","elementStart":0,"elementEnd":17,"chunkStart":0,"chunkEnd":17},{"elementId":"el_000003","elementStart":0,"elementEnd":41,"chunkStart":19,"chunkEnd":60}]},
    {"level":"child","ordinal":1,"parentOrdinal":0,"kind":"equation","sectionPath":["el_000000"],"contextHeader":"T › 1 Introduction","text":"The loss is\n\nL = 𝑡 + 1 (1)","tokenEstimate":7,"pieces":[{"elementId":"el_000001","elementStart":18,"elementEnd":29,"chunkStart":0,"chunkEnd":11},{"elementId":"el_000002","elementStart":0,"elementEnd":14,"chunkStart":13,"chunkEnd":27}]},
    {"level":"child","ordinal":2,"parentOrdinal":null,"kind":"reference","sectionPath":["el_000004"],"contextHeader":"T › References","text":"[1] A. Author, A paper on ResNet-50 (2020).","tokenEstimate":11,"pieces":[{"elementId":"el_000005","elementStart":0,"elementEnd":43,"chunkStart":0,"chunkEnd":43}]}
  ]$json$),
  ('stats', '{"children": 3, "parents": 1}');

insert into t select 'b1', build_id from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf1'),
  'doc-v1', 'pdfjs-6.4.299/pt-v1', (select value from j where name = 'quality'), (select value from j where name = 'pages'), (select value from j where name = 'elements'));
insert into t select 'b2', build_id from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf1'),
  'doc-v2', 'pdfjs-6.4.299/pt-v1', (select value from j where name = 'quality'), (select value from j where name = 'pages'), (select value from j where name = 'elements'));

create function pg_temp.store(build text, version text, chunks jsonb default null)
returns table (chunk_set_id uuid, status text, created boolean, chunk_count integer) language sql as $$
  select * from public.insert_chunk_set((select id from t where name = build), version, (select value from j where name = 'stats'),
    coalesce(chunks, (select value from j where name = 'chunks')))
$$;
create function pg_temp.variant(path text[], value jsonb) returns jsonb language sql as $$
  select jsonb_set((select value from j where name = 'chunks'), path, value)
$$;
create function pg_temp.set_count(build text, version text) returns bigint language sql as $$
  select count(*) from public.chunk_sets where build_id = (select id from t where name = build) and chunker_version = version
$$;

-- 3. One call stores the whole set, as ready, with its provenance.
insert into t select 's1', chunk_set_id from pg_temp.store('b1', 'chunk-v1') where created and status = 'ready' and chunk_count = 3;
select pg_temp.expect((select count(*) from t where name = 's1') = 1, 'insert_chunk_set returns a new ready set with chunk_count = 3 children (created = true)');
select pg_temp.expect((select count(*) filter (where level = 'child') = 3 and count(*) filter (where level = 'parent') = 1 from public.chunks
  where chunk_set_id = (select id from t where name = 's1')), 'the set has 3 children and 1 parent');
select pg_temp.expect((select count(*) from public.chunk_elements ce join public.chunks c on c.id = ce.chunk_id where c.chunk_set_id = (select id from t where name = 's1')) = 8,
  'it has 8 provenance rows');
select pg_temp.expect((select bool_and(case when c.kind = 'reference' then c.parent_chunk_id is null else p.level = 'parent' and p.ordinal = 0 end)
  from public.chunks c left join public.chunks p on p.id = c.parent_chunk_id
  where c.chunk_set_id = (select id from t where name = 's1') and c.level = 'child'), 'children point at parent 0; the reference child has no parent');
select pg_temp.expect((select section_path = array['el_000000'] and context_header = 'T › 1 Introduction' and token_estimate = 7
  from public.chunks where chunk_set_id = (select id from t where name = 's1') and level = 'child' and ordinal = 1), 'chunk fields: section path, header, token estimate');
select pg_temp.expect((select stats = '{"children": 3, "parents": 1}' from public.chunk_sets where id = (select id from t where name = 's1')), 'stats stored');
select pg_temp.expect(not exists (select 1 from public.chunk_set_provenance_problems((select id from t where name = 's1'))), 'chunk_set_provenance_problems finds nothing in the stored set');
-- Provenance slices back to element text in UTF-16 offsets; substr() with the same offsets would be off after 𝑡.
select pg_temp.expect((select bool_and(public.utf16_slice(c.text, ce.char_start, ce.char_end) = public.utf16_slice(e.text, ce.element_start, ce.element_end))
  from public.chunk_elements ce join public.chunks c on c.id = ce.chunk_id join public.document_elements e on e.build_id = ce.build_id and e.id = ce.element_id
  where c.chunk_set_id = (select id from t where name = 's1')), 'every piece is the verbatim slice of its element');
select pg_temp.expect((select substr(e.text, ce.element_start + 1, ce.element_end - ce.element_start) <> 'The loss is'
  from public.chunk_elements ce join public.chunks c on c.id = ce.chunk_id join public.document_elements e on e.build_id = ce.build_id and e.id = ce.element_id
  where c.chunk_set_id = (select id from t where name = 's1') and c.level = 'child' and c.ordinal = 1 and ce.char_start = 0), 'offsets are UTF-16 units, not PostgreSQL characters (documented)');

-- 4. Full-text vectors (§6.4).
select pg_temp.expect((select fts @@ websearch_to_tsquery('english', 'studies weight') from public.chunks
  where chunk_set_id = (select id from t where name = 's1') and level = 'child' and ordinal = 0), 'english FTS stems (studies, weight)');
select pg_temp.expect((select fts_simple @@ to_tsquery('simple', 'attention') and fts @@ websearch_to_tsquery('english', 'attention')
  and not fts_simple @@ to_tsquery('simple', 'atten') from public.chunks
  where chunk_set_id = (select id from t where name = 's1') and level = 'child' and ordinal = 0), 'line-end hyphenation inside a word is joined for FTS (atten-\ntion)');
select pg_temp.expect((select fts_simple @@ to_tsquery('simple', 'selfattention') and text like 'We study%Self-' || E'\n' || 'attention%' from public.chunks
  where chunk_set_id = (select id from t where name = 's1') and level = 'child' and ordinal = 0), 'a compound broken at a line end is joined too (documented); the stored text is unchanged');
select pg_temp.expect((select fts_simple @@ websearch_to_tsquery('simple', 'ResNet-50') from public.chunks
  where chunk_set_id = (select id from t where name = 's1') and kind = 'reference'), 'simple FTS keeps exact tokens (ResNet-50)');
select pg_temp.expect((select ts_filter(fts, '{c}') @@ to_tsquery('english', 'introduction') and not ts_filter(fts, '{a}') @@ to_tsquery('english', 'introduction')
  and ts_filter(fts, '{a}') @@ to_tsquery('english', 'study') and not fts_simple @@ to_tsquery('simple', 'introduction') from public.chunks
  where chunk_set_id = (select id from t where name = 's1') and level = 'child' and ordinal = 0), 'the header is in english FTS at weight C only, the text at weight A; simple has no header');
select pg_temp.expect((select string_agg(level || ordinal, ',' order by ts_rank_cd(fts, q, 32) desc, level, ordinal)
  from public.chunks, websearch_to_tsquery('english', 'loss') q where chunk_set_id = (select id from t where name = 's1') and fts @@ q) = 'child1,parent0',
  'websearch_to_tsquery + ts_rank_cd(fts, q, 32) finds the equation chunk and its parent');
select pg_temp.expect((select count(*) from public.chunks, websearch_to_tsquery('english', 'introduction') q
  where chunk_set_id = (select id from t where name = 's1') and fts @@ q and kind <> 'reference') = 3, 'a header term matches every chunk of its section');

-- 5. A rerun returns the stored set and writes nothing; a building or failed set is replaced; a retired one is kept.
select pg_temp.expect((select row(chunk_set_id, status, created, chunk_count) from pg_temp.store('b1', 'chunk-v1')) = row((select id from t where name = 's1'), 'ready'::text, false, 3),
  'a rerun returns the ready set (created = false)');
select pg_temp.expect((select count(*) from public.chunk_sets) = 1 and (select count(*) from public.chunks) = 4 and (select count(*) from public.chunk_elements) = 8, 'a rerun duplicates nothing');
insert into public.chunk_sets (build_id, chunker_version, status) values ((select id from t where name = 'b1'), 'chunk-v0', 'building');
insert into t select 'leftover', id from public.chunk_sets where chunker_version = 'chunk-v0';
insert into public.chunks (chunk_set_id, ordinal, level, kind, context_header, text, token_estimate)
  values ((select id from t where name = 'leftover'), 0, 'child', 'text', 'T', 'orphan', 2);
insert into t select 's0', chunk_set_id from pg_temp.store('b1', 'chunk-v0') where created and status = 'ready';
select pg_temp.expect((select id from t where name = 's0') is distinct from (select id from t where name = 'leftover')
  and not exists (select 1 from public.chunk_sets where id = (select id from t where name = 'leftover'))
  and not exists (select 1 from public.chunks where text = 'orphan'), 'a leftover building set is deleted with its rows and rebuilt');
update public.chunk_sets set status = 'retired' where id = (select id from t where name = 's0');
select pg_temp.expect((select row(chunk_set_id, status, created) from pg_temp.store('b1', 'chunk-v0')) = row((select id from t where name = 's0'), 'retired'::text, false),
  'a retired set is returned unchanged');
insert into public.chunk_sets (build_id, chunker_version, status) values ((select id from t where name = 'b1'), 'chunk-v8', 'building');
update public.chunk_sets set status = 'failed' where chunker_version = 'chunk-v8';
select pg_temp.expect((select status = 'ready' and created from pg_temp.store('b1', 'chunk-v8')), 'a failed set is replaced');
select pg_temp.expect((select status = 'ready' and created from pg_temp.store('b2', 'chunk-v1')), 'another build gets its own set');

-- 6. Invalid sets are refused whole: nothing of them remains.
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x1', pg_temp.variant('{3,pieces}', '[]'))$$, '23514', 'a chunk without provenance');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x2', jsonb_set(pg_temp.variant('{2,pieces,0,elementStart}', '17'), '{2,pieces,0,elementEnd}', '28'))$$, '23514',
  'a piece whose text differs from its element (PostgreSQL character offsets instead of UTF-16)');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x3', jsonb_set(pg_temp.variant('{2,pieces,0,elementStart}', '19'), '{2,pieces,0,elementEnd}', '30'))$$, '23514',
  'a piece past the end of its element');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x4', jsonb_set(pg_temp.variant('{3,pieces,0,chunkStart}', '1'), '{3,pieces,0,chunkEnd}', '44'))$$, '23514',
  'pieces that do not cover the chunk text');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x5', pg_temp.variant('{1,pieces,0,chunkEnd}', '16'))$$, '23514', 'a piece whose two ranges differ in length');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x6', pg_temp.variant('{3,pieces,0,elementId}', '"el_000099"'))$$, '23503', 'a piece naming an element the build does not have');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x7', pg_temp.variant('{1,parentOrdinal}', '5'))$$, '23503', 'a child naming a missing parent');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x8', pg_temp.variant('{1,kind}', '"bogus"'))$$, '23514', 'an unknown kind');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-x9', pg_temp.variant('{1,level}', '"grandchild"'))$$, '23514', 'an unknown level');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-xa', pg_temp.variant('{1,text}', to_jsonb(repeat('x', 12001))))$$, '23514', 'text over 12,000 characters');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-xb', pg_temp.variant('{1,tokenEstimate}', '0'))$$, '23514', 'a zero token estimate');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-xc', pg_temp.variant('{0,contextHeader}', '""'))$$, '23514', 'an empty context header');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-xd', '[{"level":"parent","ordinal":0,"parentOrdinal":null,"kind":"text","sectionPath":[],"contextHeader":"T","text":"x","tokenEstimate":1,"pieces":[{"elementId":"el_000005","elementStart":0,"elementEnd":1,"chunkStart":0,"chunkEnd":1}]}]')$$, '23514',
  'a set without child chunks');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-xe', '[]')$$, '22023', 'no chunks');
select pg_temp.fails($$select * from pg_temp.store('b1', 'chunk-xf', '{}')$$, '22023', 'chunks not an array');
select pg_temp.fails($$select * from public.insert_chunk_set((select id from t where name = 'b1'), 'chunk-xg', '[]', (select value from j where name = 'chunks'))$$, '22023', 'stats not an object');
select pg_temp.fails($$select * from pg_temp.store('b1', 'Chunk V1')$$, '23514', 'a malformed chunker version');
select pg_temp.expect((select count(*) from public.chunk_sets where chunker_version like 'chunk-x%' or chunker_version = 'Chunk V1') = 0, 'no partial set was left behind');
update public.document_builds set status = 'failed' where id = (select id from t where name = 'b2');
select pg_temp.fails($$select * from pg_temp.store('b2', 'chunk-v2')$$, '23503', 'a build that is not ready');
select pg_temp.fails($$select * from public.insert_chunk_set(gen_random_uuid(), 'chunk-v1', '{}', (select value from j where name = 'chunks'))$$, '23503', 'a missing build');
update public.document_builds set status = 'ready' where id = (select id from t where name = 'b2');

-- 7. Direct writes: a set becomes ready only with complete provenance, and is immutable afterwards.
select pg_temp.fails($$insert into public.chunk_sets (build_id, chunker_version, status) values ((select id from t where name = 'b1'), 'chunk-y1', 'ready')$$, '23514',
  'a set cannot be inserted as ready');
insert into public.chunk_sets (build_id, chunker_version, status) values ((select id from t where name = 'b1'), 'chunk-y2', 'building');
insert into t select 'y2', id from public.chunk_sets where chunker_version = 'chunk-y2';
insert into public.chunks (chunk_set_id, ordinal, level, kind, context_header, text, token_estimate)
  values ((select id from t where name = 'y2'), 0, 'child', 'reference', 'T', '[1] A. Author', 4);
insert into t select 'y2c', id from public.chunks where chunk_set_id = (select id from t where name = 'y2');
select pg_temp.fails($$update public.chunk_sets set status = 'ready' where id = (select id from t where name = 'y2')$$, '23514', 'a chunk without provenance blocks ready');
-- A piece of the same text from the other build: it passes the foreign key, but the set is not ready-able.
insert into public.chunk_elements (chunk_id, build_id, element_id, char_start, char_end, element_start, element_end)
  values ((select id from t where name = 'y2c'), (select id from t where name = 'b2'), 'el_000005', 0, 13, 0, 13);
select pg_temp.fails($$update public.chunk_sets set status = 'ready' where id = (select id from t where name = 'y2')$$, '23514', 'a piece from another build blocks ready');
update public.chunk_elements set build_id = (select id from t where name = 'b1') where chunk_id = (select id from t where name = 'y2c');
update public.chunk_sets set status = 'ready', chunk_count = 99 where id = (select id from t where name = 'y2');
select pg_temp.expect((select status = 'ready' and chunk_count = 1 from public.chunk_sets where id = (select id from t where name = 'y2')),
  'with complete provenance the set becomes ready, and chunk_count is counted, not taken');
select pg_temp.fails($$insert into public.chunks (chunk_set_id, ordinal, level, kind, context_header, text, token_estimate) values ((select id from t where name = 'y2'), 1, 'child', 'text', 'T', 'late', 1)$$, '23514',
  'no chunk can be added to a ready set');
select pg_temp.fails($$update public.chunks set text = 'changed' where id = (select id from t where name = 'y2c')$$, '23514', 'a chunk of a ready set cannot change');
select pg_temp.fails($$delete from public.chunks where id = (select id from t where name = 'y2c')$$, '23514', 'a chunk of a ready set cannot be deleted on its own');
select pg_temp.fails($$delete from public.chunk_elements where chunk_id = (select id from t where name = 'y2c')$$, '23514', 'provenance of a ready set cannot be deleted');
select pg_temp.fails($$update public.chunk_elements set element_end = 12, char_end = 12 where chunk_id = (select id from t where name = 'y2c')$$, '23514', 'provenance of a ready set cannot change');
select pg_temp.fails($$insert into public.chunk_elements (chunk_id, build_id, element_id, char_start, char_end, element_start, element_end) values ((select id from t where name = 'y2c'), (select id from t where name = 'b1'), 'el_000001', 20, 22, 0, 2)$$, '23514',
  'no provenance can be added to a ready set');
select pg_temp.fails($$update public.chunk_sets set status = 'building' where id = (select id from t where name = 'y2')$$, '23514', 'ready cannot go back to building');
select pg_temp.fails($$update public.chunk_sets set stats = '{"x": 1}' where id = (select id from t where name = 'y2')$$, '23514', 'a ready set''s stats are immutable');
select pg_temp.fails($$update public.chunk_sets set chunker_version = 'chunk-y3' where id = (select id from t where name = 'y2')$$, '23514', 'a set''s version is immutable');
update public.chunk_sets set status = 'retired' where id = (select id from t where name = 'y2');
select pg_temp.fails($$update public.chunk_sets set status = 'ready' where id = (select id from t where name = 'y2')$$, '23514', 'retired cannot go back to ready');
delete from public.chunk_sets where id = (select id from t where name = 'y2');
select pg_temp.expect(not exists (select 1 from public.chunks where id = (select id from t where name = 'y2c'))
  and not exists (select 1 from public.chunk_elements where chunk_id = (select id from t where name = 'y2c')), 'deleting a whole set cascades to its chunks and provenance');
select pg_temp.fails($$delete from public.document_builds where id = (select id from t where name = 'b2')$$, '23503', 'a build with a chunk set cannot be deleted');
select pg_temp.fails($$delete from public.document_elements where build_id = (select id from t where name = 'b1') and id = 'el_000001'$$, '23503', 'an element with provenance cannot be deleted');
delete from public.chunk_sets where build_id = (select id from t where name = 'b2');
delete from public.document_builds where id = (select id from t where name = 'b2');
select pg_temp.expect(not exists (select 1 from public.document_builds where id = (select id from t where name = 'b2')), 'without its chunk sets the build can be deleted');

reset role;
rollback;
