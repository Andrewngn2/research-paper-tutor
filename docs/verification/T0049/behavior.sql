-- T0049 behavior checks for a DISPOSABLE database only: it creates users, shared papers, builds, chunk sets, index
-- versions and embeddings, then exercises the six search functions. Run as the database owner after the migration.
-- Statements run as service_role, the role the server uses. Every check prints "PASS <name>" or raises an exception
-- that stops the script. Everything runs in one transaction that is rolled back at the end.
--
-- Locally `vector` is a STUB with a SQL cosine-distance operator (docs/verification/T0049/stub-vector/); on Supabase
-- the same checks run on pgvector. Distances are compared with a tolerance of 1e-6, so pgvector's float4 arithmetic
-- passes too.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.expect(ok boolean, name text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL %', name; end if;
  raise notice 'PASS %', name;
end $$;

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

-- 0. Control: the API roles would receive new public functions by default, so the migration's revokes matter.
create function public.t0049_default_privilege_probe() returns int language sql as 'select 1';
select pg_temp.expect(has_function_privilege('anon', 'public.t0049_default_privilege_probe()', 'execute'), 'default privileges grant new functions to anon (control)');
drop function public.t0049_default_privilege_probe();

-- 1. Browser roles cannot call any search function.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select * from public.search_scope(array[gen_random_uuid()])',
      'select * from public.describe_search_scope(array[gen_random_uuid()])',
      'select * from public.search_chunks_dense(array[gen_random_uuid()], ''gemini-embedding-2@768'', ''[]'', 1)',
      'select * from public.search_chunks_fts(array[gen_random_uuid()], ''x'', ''english'', false, 1)',
      'select * from public.search_elements_by_label(array[gen_random_uuid()], array[''(1)''], false, 1)',
      'select * from public.load_search_chunks(array[gen_random_uuid()], array[gen_random_uuid()])'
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
  raise notice 'PASS anon and authenticated get insufficient_privilege on the 6 search functions';
end $$;

-- 2. Fixture. Users A and B; four versions with the same small build (8 elements: two sections, an equation "(3)",
--    "Table 2", a paragraph split into two overlapping windows, a reference "[1]"), each chunked into 2 parents and 6
--    children (5 embeddable, 1 reference) and indexed with one-hot vectors (child ordinal n → dimension n + 1).
--      v1: in A's library, published.            v2: only in B's library, published.
--      v3: in A's library, validated but never published.
--      v4: in A's library, published twice (iv4a retired, iv4b active).
create temp table t (name text primary key, id uuid);
create temp table j (name text primary key, value jsonb);
grant all on t, j to service_role;
insert into auth.users (id) values ('a0490000-0000-4000-8000-00000000000a'), ('b0490000-0000-4000-8000-00000000000b');
insert into t values ('A', 'a0490000-0000-4000-8000-00000000000a'), ('B', 'b0490000-0000-4000-8000-00000000000b');
insert into j values
  ('pages', $json$[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "1 Introduction\nWe train the transformer with a warmup schedule because large learning rates diverge.\nA = softmax(QK) V (3)\nTable 2: BLEU scores on WMT for each model size.\n2 Results\nOur model reaches 28.4 BLEU. It outperforms the baseline by two points. The gain holds across pairs.\nReferences\n[1] A. Author, Attention is all you need (2017).\n", "lineBoxes": []}]$json$),
  ('elements', $json$[{"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "1 Introduction", "pdfSpans": [{"page": 1, "start": 0, "end": 14}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"}, {"id": "el_000001", "ordinal": 1, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "We train the transformer with a warmup schedule because large learning rates diverge.", "pdfSpans": [{"page": 1, "start": 15, "end": 100}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"}, {"id": "el_000002", "ordinal": 2, "kind": "equation", "sectionPath": ["el_000000"], "text": "A = softmax(QK) V (3)", "pdfSpans": [{"page": 1, "start": 101, "end": 122}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf", "label": "(3)", "latex": "A=\\mathrm{softmax}(QK^T)V"}, {"id": "el_000003", "ordinal": 3, "kind": "table_caption", "sectionPath": ["el_000000"], "text": "Table 2: BLEU scores on WMT for each model size.", "pdfSpans": [{"page": 1, "start": 123, "end": 171}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf", "label": "Table 2"}, {"id": "el_000004", "ordinal": 4, "kind": "heading", "sectionPath": [], "text": "2 Results", "pdfSpans": [{"page": 1, "start": 172, "end": 181}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"}, {"id": "el_000005", "ordinal": 5, "kind": "paragraph", "sectionPath": ["el_000004"], "text": "Our model reaches 28.4 BLEU. It outperforms the baseline by two points. The gain holds across pairs.", "pdfSpans": [{"page": 1, "start": 182, "end": 282}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"}, {"id": "el_000006", "ordinal": 6, "kind": "heading", "sectionPath": [], "text": "References", "pdfSpans": [{"page": 1, "start": 283, "end": 293}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"}, {"id": "el_000007", "ordinal": 7, "kind": "reference_entry", "sectionPath": ["el_000006"], "text": "[1] A. Author, Attention is all you need (2017).", "pdfSpans": [{"page": 1, "start": 294, "end": 342}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf", "label": "[1]"}]$json$),
  ('chunks', $json$[{"level": "parent", "ordinal": 0, "parentOrdinal": null, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "We train the transformer with a warmup schedule because large learning rates diverge.\n\nA = softmax(QK) V (3)\n\nTable 2: BLEU scores on WMT for each model size.", "tokenEstimate": 40, "pieces": [{"elementId": "el_000001", "elementStart": 0, "elementEnd": 85, "chunkStart": 0, "chunkEnd": 85}, {"elementId": "el_000002", "elementStart": 0, "elementEnd": 21, "chunkStart": 87, "chunkEnd": 108}, {"elementId": "el_000003", "elementStart": 0, "elementEnd": 48, "chunkStart": 110, "chunkEnd": 158}]}, {"level": "parent", "ordinal": 1, "parentOrdinal": null, "kind": "text", "sectionPath": ["el_000004"], "contextHeader": "T › 2 Results", "text": "Our model reaches 28.4 BLEU. It outperforms the baseline by two points. The gain holds across pairs.", "tokenEstimate": 25, "pieces": [{"elementId": "el_000005", "elementStart": 0, "elementEnd": 100, "chunkStart": 0, "chunkEnd": 100}]}, {"level": "child", "ordinal": 0, "parentOrdinal": 0, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "We train the transformer with a warmup schedule because large learning rates diverge.", "tokenEstimate": 22, "pieces": [{"elementId": "el_000001", "elementStart": 0, "elementEnd": 85, "chunkStart": 0, "chunkEnd": 85}]}, {"level": "child", "ordinal": 1, "parentOrdinal": 0, "kind": "equation", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "A = softmax(QK) V (3)", "tokenEstimate": 6, "pieces": [{"elementId": "el_000002", "elementStart": 0, "elementEnd": 21, "chunkStart": 0, "chunkEnd": 21}]}, {"level": "child", "ordinal": 2, "parentOrdinal": 0, "kind": "table", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Introduction", "text": "Table 2: BLEU scores on WMT for each model size.", "tokenEstimate": 12, "pieces": [{"elementId": "el_000003", "elementStart": 0, "elementEnd": 48, "chunkStart": 0, "chunkEnd": 48}]}, {"level": "child", "ordinal": 3, "parentOrdinal": 1, "kind": "text", "sectionPath": ["el_000004"], "contextHeader": "T › 2 Results", "text": "Our model reaches 28.4 BLEU. It outperforms the baseline by two points.", "tokenEstimate": 18, "pieces": [{"elementId": "el_000005", "elementStart": 0, "elementEnd": 71, "chunkStart": 0, "chunkEnd": 71}]}, {"level": "child", "ordinal": 4, "parentOrdinal": 1, "kind": "text", "sectionPath": ["el_000004"], "contextHeader": "T › 2 Results", "text": "It outperforms the baseline by two points. The gain holds across pairs.", "tokenEstimate": 18, "pieces": [{"elementId": "el_000005", "elementStart": 29, "elementEnd": 100, "chunkStart": 0, "chunkEnd": 71}]}, {"level": "child", "ordinal": 5, "parentOrdinal": null, "kind": "reference", "sectionPath": ["el_000006"], "contextHeader": "T › References", "text": "[1] A. Author, Attention is all you need (2017).", "tokenEstimate": 12, "pieces": [{"elementId": "el_000007", "elementStart": 0, "elementEnd": 48, "chunkStart": 0, "chunkEnd": 48}]}]$json$);
set local role service_role;

create function pg_temp.idx(name_ text) returns uuid language sql as $$ select id from t where name = name_ $$;
create function pg_temp.onehot(n integer, x double precision default 1) returns jsonb language sql as $$
  select jsonb_agg(case when g = n then x else 0 end order by g) from generate_series(1, 768) g
$$;
-- The query: 0.8 on dimension 4 (child 3) and 0.6 on dimension 2 (child 1), unit length.
create function pg_temp.query() returns jsonb language sql as $$
  select jsonb_agg(case g when 4 then 0.8 when 2 then 0.6 else 0 end order by g) from generate_series(1, 768) g
$$;
create function pg_temp.version(arxiv text, sha text) returns uuid language plpgsql as $$
declare v uuid;
begin
  select id into v from public.get_or_create_paper_version(arxiv, 1, 'Paper ' || arxiv, '["A"]', '', '{}', null, null, '{}');
  insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url) values
    (v, 'pdf', repeat(sha, 32), 1000, 'sha256/' || sha || '/' || repeat(sha, 32) || '.pdf', 'https://export.arxiv.org/pdf/' || arxiv || 'v1');
  return v;
end $$;
-- Build, chunk set and a validated index version over it (not published).
create function pg_temp.index(v uuid, builder text) returns uuid language plpgsql as $$
declare b uuid; s uuid; iv uuid; c record;
begin
  select build_id into b from public.insert_document_build(v, (select sf.id from public.source_files sf where sf.paper_version_id = v and sf.kind = 'pdf'),
    builder, 'pdfjs-6.4.299/pt-v1', '{"pageCount": 1, "warnings": []}', (select value from j where name = 'pages'), (select value from j where name = 'elements'));
  select chunk_set_id into s from public.insert_chunk_set(b, 'chunk-v1', '{}', (select value from j where name = 'chunks'));
  select index_version_id into iv from public.ensure_index_version(s, 'gemini-embedding-2@768');
  for c in select ch.id, ch.ordinal from public.chunks ch where ch.chunk_set_id = s and ch.level = 'child' and ch.kind <> 'reference' loop
    perform public.insert_chunk_embeddings(iv, jsonb_build_array(jsonb_build_object('chunkId', c.id, 'embedding', pg_temp.onehot(c.ordinal + 1))));
  end loop;
  if (select status from public.validate_index_version(iv)) <> 'validating' then raise exception 'fixture index did not validate'; end if;
  return iv;
end $$;
create function pg_temp.child(iv text, ord integer, lvl text default 'child') returns uuid language sql as $$
  select c.id from public.chunks c join public.index_versions i on i.chunk_set_id = c.chunk_set_id
  where i.id = pg_temp.idx(iv) and c.level = lvl and c.ordinal = ord
$$;

insert into t values ('v1', pg_temp.version('2611.49001', 'a1')), ('v2', pg_temp.version('2611.49002', 'a2')),
  ('v3', pg_temp.version('2611.49003', 'a3')), ('v4', pg_temp.version('2611.49004', 'a4'));
insert into t values ('iv1', pg_temp.index(pg_temp.idx('v1'), 'doc-v1')), ('iv2', pg_temp.index(pg_temp.idx('v2'), 'doc-v1')),
  ('iv3', pg_temp.index(pg_temp.idx('v3'), 'doc-v1')), ('iv4a', pg_temp.index(pg_temp.idx('v4'), 'doc-v1'));
select pg_temp.expect((select state = 'published' from public.publish_index_version(pg_temp.idx('iv1'), null)), 'fixture: iv1 published');
select pg_temp.expect((select state = 'published' from public.publish_index_version(pg_temp.idx('iv2'), null)), 'fixture: iv2 published');
select pg_temp.expect((select state = 'published' from public.publish_index_version(pg_temp.idx('iv4a'), null)), 'fixture: iv4a published');
insert into t values ('iv4b', pg_temp.index(pg_temp.idx('v4'), 'doc-v2'));
select pg_temp.expect((select state = 'published' from public.publish_index_version(pg_temp.idx('iv4b'), pg_temp.idx('iv4a'))), 'fixture: iv4b published over iv4a (iv4a retired)');
select * from public.add_library_item(pg_temp.idx('A'), pg_temp.idx('v1')) \gset
select * from public.add_library_item(pg_temp.idx('B'), pg_temp.idx('v2')) \gset
select * from public.add_library_item(pg_temp.idx('A'), pg_temp.idx('v3')) \gset
select * from public.add_library_item(pg_temp.idx('A'), pg_temp.idx('v4')) \gset

-- 3. Authorization comes from authorize_paper_scope (T0042): A sees v1, v3 (no active index) and v4 (iv4b), not v2.
select pg_temp.expect((select array_agg(row(paper_version_id, active_index_version_id)::text order by paper_version_id::text) =
    (select array_agg(x order by x) from unnest(array[row(pg_temp.idx('v1'), pg_temp.idx('iv1'))::text, row(pg_temp.idx('v3'), null::uuid)::text, row(pg_temp.idx('v4'), pg_temp.idx('iv4b'))::text]) x)
  from public.authorize_paper_scope(pg_temp.idx('A'), array[pg_temp.idx('v1'), pg_temp.idx('v2'), pg_temp.idx('v3'), pg_temp.idx('v4')])),
  'authorize_paper_scope gives A v1 → iv1, v3 → null (unpublished), v4 → iv4b, and nothing for B''s v2');

-- 4. describe_search_scope / search_scope: ready and active index versions only, in the order given.
select pg_temp.expect((select array_agg(index_version_id order by ord) = array[pg_temp.idx('iv4b'), pg_temp.idx('iv1')]
  from (select index_version_id, row_number() over () as ord from public.describe_search_scope(array[pg_temp.idx('iv4b'), pg_temp.idx('iv3'), pg_temp.idx('iv4a'), pg_temp.idx('iv1')])) s),
  'describe_search_scope keeps iv4b and iv1 in request order and leaves out the unpublished iv3 and the retired iv4a');
select pg_temp.expect((select row(paper_version_id, build_id, embedding_space_id, child_count) is not distinct from
    row(pg_temp.idx('v1'), (select build_id from public.index_versions where id = pg_temp.idx('iv1')), 'gemini-embedding-2@768'::text, 6)
  from public.describe_search_scope(array[pg_temp.idx('iv1')])), 'it reports the version, build, space and 6 children');
select pg_temp.expect(not exists (select 1 from public.describe_search_scope(array[pg_temp.idx('iv3'), pg_temp.idx('iv4a'), gen_random_uuid()])),
  'an unpublished, a retired and an unknown index version are not searchable');
select pg_temp.fails($$select * from public.describe_search_scope('{}')$$, '22023', 'an empty scope is refused');
select pg_temp.fails($$select * from public.describe_search_scope(null)$$, '22023', 'a null scope is refused');
select pg_temp.fails($$select * from public.describe_search_scope(array[pg_temp.idx('iv1'), null])$$, '22023', 'a null element is refused');
select pg_temp.fails($$select * from public.describe_search_scope(array[pg_temp.idx('iv1'), pg_temp.idx('iv1')])$$, '22023', 'duplicates are refused');
select pg_temp.fails($$select * from public.describe_search_scope(array(select gen_random_uuid() from generate_series(1, 51)))$$, '22023', 'more than 50 index versions are refused');

-- 5. Dense: exact cosine distance, ordered, embedded children only, scoped.
select pg_temp.expect((select array_agg(chunk_id order by n) = array[pg_temp.child('iv1', 3), pg_temp.child('iv1', 1), pg_temp.child('iv1', 0), pg_temp.child('iv1', 2), pg_temp.child('iv1', 4)]
    and bool_and(index_version_id = pg_temp.idx('iv1'))
  from (select *, row_number() over () as n from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query(), 10)) d),
  'dense returns the 5 embedded children by distance (child 3, child 1, then ties in reading order), never the reference');
select pg_temp.expect((select array_agg(round(distance::numeric, 6) order by n) = array[0.2, 0.4, 1, 1, 1]::numeric[]
  from (select *, row_number() over () as n from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query(), 10)) d),
  'the distances are 1 − cosine: 0.2, 0.4, 1, 1, 1');
select pg_temp.expect((select count(*) = 2 from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query(), 2)), 'the limit applies');
select pg_temp.expect((select count(*) = 10 and count(distinct index_version_id) = 2
  from public.search_chunks_dense(array[pg_temp.idx('iv1'), pg_temp.idx('iv4b')], 'gemini-embedding-2@768', pg_temp.query(), 50)),
  'a two-version scope searches both (10 rows)');
select pg_temp.expect(not exists (select 1 from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query(), 50) d
  join public.chunks c on c.id = d.chunk_id join public.index_versions i on i.chunk_set_id = c.chunk_set_id where i.id <> pg_temp.idx('iv1')),
  'no row comes from outside the scope');
select pg_temp.expect(not exists (select 1 from public.search_chunks_dense(array[pg_temp.idx('iv3'), pg_temp.idx('iv4a')], 'gemini-embedding-2@768', pg_temp.query(), 50)),
  'dense over an unpublished and a retired index version returns nothing');
reset role;
insert into public.embedding_spaces (id, provider, model, dimensions, doc_task, query_task, normalized, status)
  values ('other-model@768', 'gemini', 'other-model', 768, 'd {text}', 'q {query}', true, 'active');
set local role service_role;
select pg_temp.expect(not exists (select 1 from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'other-model@768', pg_temp.query(), 50)),
  'dense filters the embedding space: another space finds nothing in iv1');
select pg_temp.fails($$select * from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'unknown@768', pg_temp.query(), 5)$$, '22023', 'an unknown space is refused');
select pg_temp.fails($$select * from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query() - 0, 5)$$, '22023', '767 values are refused');
select pg_temp.fails($$select * from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', (pg_temp.query() - 0) || '"0.1"'::jsonb, 5)$$, '22023', 'a non-number value is refused');
select pg_temp.fails($$select * from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', '{}'::jsonb, 5)$$, '22023', 'a non-array vector is refused');
select pg_temp.fails($$select * from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query(), 0)$$, '22023', 'limit 0 is refused');
select pg_temp.fails($$select * from public.search_chunks_dense(array[pg_temp.idx('iv1')], 'gemini-embedding-2@768', pg_temp.query(), 201)$$, '22023', 'limit 201 is refused');
select pg_temp.fails($$select * from public.search_chunks_dense('{}', 'gemini-embedding-2@768', pg_temp.query(), 5)$$, '22023', 'dense validates the scope');

-- 6. Full-text search.
select pg_temp.expect((select chunk_id = pg_temp.child('iv1', 0) from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'Why does the warmup help with large learning rates?', 'english', false, 10) limit 1),
  'english: the warmup question finds child 0 first');
select pg_temp.expect((select matched_terms = 4 and query_terms = 5 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'Why does the warmup help with large learning rates?', 'english', false, 10) limit 1),
  'english: child 0 matches 4 of the 5 query lexemes (warmup, larg, learn, rate; not help; "why", "does", "the", "with" are stop words)');
select pg_temp.expect((select count(*) = 2 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'outperformed', 'english', false, 10)),
  'english stems: "outperformed" finds both windows containing "outperforms"');
select pg_temp.expect(not exists (select 1 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'outperformed', 'simple', false, 10)),
  'simple does not stem: "outperformed" finds nothing');
select pg_temp.expect((select array_agg(chunk_id order by chunk_id) = (select array_agg(x order by x) from unnest(array[pg_temp.child('iv1', 2), pg_temp.child('iv1', 3)]) x)
  from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'BLEU', 'simple', false, 10)), 'simple: "BLEU" finds the table caption and the first window');
select pg_temp.expect((select array_agg(chunk_id) = array[pg_temp.child('iv1', 3)] from public.search_chunks_fts(array[pg_temp.idx('iv1')], '28.4', 'simple', false, 10)),
  'simple: the exact token "28.4" finds only the window that contains it');
select pg_temp.expect((select count(*) = 3 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'introduction', 'english', false, 10)),
  'english includes the context header: "introduction" finds the 3 children of section 1');
select pg_temp.expect(not exists (select 1 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'introduction', 'simple', false, 10)),
  'simple searches the chunk text only');
select pg_temp.expect(not exists (select 1 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'attention need', 'english', false, 10)),
  'the reference chunk is not searched by default');
select pg_temp.expect((select array_agg(chunk_id) = array[pg_temp.child('iv1', 5)] from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'attention need', 'english', true, 10)),
  'with p_include_references the reference chunk is found');
select pg_temp.expect(not exists (select 1 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'what is the', 'english', false, 10)),
  'a question of stop words only returns nothing');
select pg_temp.expect((select count(*) >= 0 from public.search_chunks_fts(array[pg_temp.idx('iv1')], $q$it's O'Brien \alpha & | ! :* "x" (y)$q$, 'english', false, 10)),
  'quotes, backslashes and tsquery operators in the question are data, not syntax');
select pg_temp.expect((select score > 0 and score <= 1 from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'warmup', 'english', false, 10) limit 1),
  'scores are ts_rank_cd with normalization 32 (in (0, 1])');
select pg_temp.expect(not exists (select 1 from public.search_chunks_fts(array[pg_temp.idx('iv3'), pg_temp.idx('iv4a')], 'warmup', 'english', true, 10)),
  'full-text search over an unpublished and a retired index version returns nothing');
select pg_temp.expect((select bool_and(index_version_id = pg_temp.idx('iv2')) and count(*) = 1 from public.search_chunks_fts(array[pg_temp.idx('iv2')], 'warmup', 'simple', false, 10)),
  'each scope sees only its own chunks');
select pg_temp.fails($$select * from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'x', 'german', false, 5)$$, '22023', 'another configuration is refused');
select pg_temp.fails($$select * from public.search_chunks_fts(array[pg_temp.idx('iv1')], '', 'english', false, 5)$$, '22023', 'an empty question is refused');
select pg_temp.fails($$select * from public.search_chunks_fts(array[pg_temp.idx('iv1')], repeat('a', 4001), 'english', false, 5)$$, '22023', 'a question over 4,000 characters is refused');
select pg_temp.fails($$select * from public.search_chunks_fts(array[pg_temp.idx('iv1')], 'x', 'english', null, 5)$$, '22023', 'p_include_references is required');

-- 7. Label lookup.
select pg_temp.expect((select array_agg(row(chunk_id, element_id, label)::text) = array[row(pg_temp.child('iv1', 1), 'el_000002', '(3)')::text]
  from public.search_elements_by_label(array[pg_temp.idx('iv1')], array['(3)'], false, 10)), '"(3)" finds the equation chunk and element');
select pg_temp.expect((select array_agg(chunk_id order by n) = array[pg_temp.child('iv1', 2), pg_temp.child('iv1', 1)]
  from (select *, row_number() over () as n from public.search_elements_by_label(array[pg_temp.idx('iv1')], array['TABLE 2', '(3)'], false, 10)) l),
  'labels match case-insensitively, in the order of p_labels');
select pg_temp.expect(not exists (select 1 from public.search_elements_by_label(array[pg_temp.idx('iv1')], array['[1]'], false, 10)),
  'a reference label is not looked up by default');
select pg_temp.expect((select array_agg(chunk_id) = array[pg_temp.child('iv1', 5)] from public.search_elements_by_label(array[pg_temp.idx('iv1')], array['[1]'], true, 10)),
  'with p_include_references the reference label is found');
select pg_temp.expect(not exists (select 1 from public.search_elements_by_label(array[pg_temp.idx('iv1')], array['table 7'], false, 10)), 'an absent label finds nothing');
select pg_temp.expect(not exists (select 1 from public.search_elements_by_label(array[pg_temp.idx('iv3'), pg_temp.idx('iv4a')], array['(3)'], true, 10)),
  'label lookup over an unpublished and a retired index version returns nothing');
select pg_temp.fails($$select * from public.search_elements_by_label(array[pg_temp.idx('iv1')], '{}', false, 5)$$, '22023', 'no labels is refused');
select pg_temp.fails($$select * from public.search_elements_by_label(array[pg_temp.idx('iv1')], array(select 'x' from generate_series(1, 21)), false, 5)$$, '22023', 'more than 20 labels are refused');
select pg_temp.fails($$select * from public.search_elements_by_label(array[pg_temp.idx('iv1')], array[repeat('x', 201)], false, 5)$$, '22023', 'a label over 200 characters is refused');

-- 8. Provenance load.
select pg_temp.expect((select array_agg(row(chunk_id, level)::text order by level, ordinal) = array[
    row(pg_temp.child('iv1', 3), 'child')::text, row(pg_temp.child('iv1', 4), 'child')::text, row(pg_temp.child('iv1', 1, 'parent'), 'parent')::text]
  from public.load_search_chunks(array[pg_temp.idx('iv1')], array[pg_temp.child('iv1', 3), pg_temp.child('iv1', 4)])),
  'loading the two windows returns them and their shared section parent once');
select pg_temp.expect((select section_titles = array['2 Results'] and parent_chunk_id = pg_temp.child('iv1', 1, 'parent')
    and elements = jsonb_build_array(jsonb_build_object('elementId', 'el_000005', 'chunkStart', 0, 'chunkEnd', 71, 'elementStart', 29, 'elementEnd', 100,
      'ordinal', 5, 'kind', 'paragraph', 'label', null, 'latex', null, 'pdfSpans', jsonb_build_array(jsonb_build_object('page', 1, 'start', 182, 'end', 282))))
  from public.load_search_chunks(array[pg_temp.idx('iv1')], array[pg_temp.child('iv1', 4)]) where level = 'child'),
  'a child carries its section titles, its parent and each piece with the element range, ordinal, kind and PDF spans');
select pg_temp.expect((select elements->0->>'label' = '(3)' and elements->0->>'latex' = 'A=\mathrm{softmax}(QK^T)V' and kind = 'equation'
  from public.load_search_chunks(array[pg_temp.idx('iv1')], array[pg_temp.child('iv1', 1)]) where level = 'child'),
  'the equation piece carries its label and LaTeX verbatim');
select pg_temp.expect(not exists (select 1 from public.load_search_chunks(array[pg_temp.idx('iv1')], array[pg_temp.child('iv2', 0), pg_temp.child('iv1', 0, 'parent'), gen_random_uuid()])),
  'a chunk of another scope, a parent asked for directly and an unknown ID are not loaded');
select pg_temp.expect((select count(*) = 1 from public.load_search_chunks(array[pg_temp.idx('iv1')], array[pg_temp.child('iv1', 5)])),
  'a reference child has no parent: one row');
select pg_temp.expect(not exists (select 1 from public.load_search_chunks(array[pg_temp.idx('iv4a')], array[pg_temp.child('iv4a', 0)])),
  'chunks of a retired index version are not loaded');
select pg_temp.fails($$select * from public.load_search_chunks(array[pg_temp.idx('iv1')], '{}')$$, '22023', 'no chunk IDs is refused');
select pg_temp.fails($$select * from public.load_search_chunks(array[pg_temp.idx('iv1')], array(select gen_random_uuid() from generate_series(1, 201)))$$, '22023', 'more than 200 chunk IDs are refused');

-- 9. Read-only: nothing was written by the searches (row counts unchanged since the fixture).
select pg_temp.expect((select count(*) = 4 * 5 from public.chunk_embeddings ce join public.chunks c on c.id = ce.chunk_id
  join public.chunk_sets s on s.id = c.chunk_set_id join public.document_builds b on b.id = s.build_id
  where b.paper_version_id in (pg_temp.idx('v1'), pg_temp.idx('v2'), pg_temp.idx('v3'), pg_temp.idx('v4')) and b.builder_version = 'doc-v1'), 'the fixture embeddings are intact');

reset role;
rollback;
