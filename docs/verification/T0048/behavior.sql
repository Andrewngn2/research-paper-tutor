-- T0048 behavior checks for a DISPOSABLE database only: it creates a shared paper, a source, document builds, chunk
-- sets, index versions, embeddings, usage windows and an ingestion job. Run as the database owner after the migration.
-- Statements run as service_role, the role the server uses. Every check prints "PASS <name>" or raises an exception
-- that stops the script. Everything runs in one transaction that is rolled back at the end.
--
-- Locally `vector` is a STUB (docs/verification/T0048.md): these checks cover the schema, the functions and the
-- triggers, not pgvector's own type behavior. The dimension refusal in section 6 comes from the stub's cast there and
-- from pgvector on Supabase.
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
create table public.t0048_default_privilege_probe (x int);
select pg_temp.expect(has_table_privilege('anon', 'public.t0048_default_privilege_probe', 'select'), 'default privileges grant new tables to anon (control)');
drop table public.t0048_default_privilege_probe;

-- 1. Browser roles cannot read, write or call anything new.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select count(*) from public.embedding_spaces', 'select count(*) from public.index_versions', 'select count(*) from public.chunk_embeddings',
      'select * from public.index_version_problems(gen_random_uuid())',
      'select * from public.ensure_index_version(gen_random_uuid(), ''gemini-embedding-2@768'')',
      'select * from public.list_missing_chunk_embeddings(gen_random_uuid(), 1)',
      'select * from public.insert_chunk_embeddings(gen_random_uuid(), ''[]'')',
      'select * from public.validate_index_version(gen_random_uuid())',
      'select * from public.publish_index_version(gen_random_uuid(), null)',
      'select public.reserve_embedding_usage(1, 50, 1000)',
      'select * from public.fail_ingestion_step(gen_random_uuid(), gen_random_uuid(), ''defer'', ''X'', now())'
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
  raise notice 'PASS anon and authenticated get insufficient_privilege on 3 tables and 8 functions';
end $$;

create temp table t (name text primary key, id uuid);
create temp table j (name text primary key, value jsonb);
grant all on t, j to service_role;
set local role service_role;

-- 2. The seeded space.
select pg_temp.expect((select count(*) = 1 and bool_and(model = 'gemini-embedding-2' and dimensions = 768 and normalized and status = 'active'
  and doc_task = 'title: {title} | text: {text}' and query_task = 'task: search result | query: {query}')
  from public.embedding_spaces where id = 'gemini-embedding-2@768'), 'the space gemini-embedding-2@768 is seeded');
select pg_temp.fails($$insert into public.embedding_spaces (id, provider, model, dimensions, doc_task, query_task, normalized, status)
  values ('other@1536', 'gemini', 'm', 1536, 'd', 'q', true, 'active')$$, '23514', 'a space of another size is refused (the column is vector(768))');

-- A version with its PDF, and four ready builds of small element sets (T0047's fixture; el_000001 spans page 1).
insert into t select 'v1', id from public.get_or_create_paper_version('2611.48001', 1, 'Paper', '["A"]', '', '{}', null, null, '{}');
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url) values
  ((select id from t where name = 'v1'), 'pdf', repeat('cd', 32), 1000, 'sha256/cd/' || repeat('cd', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.48001v1');
insert into t select 'pdf1', id from public.source_files where paper_version_id = (select id from t where name = 'v1');
insert into j values
  ('pages', '[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "x", "lineBoxes": []}]'),
  ('quality', '{"pageCount": 1, "warnings": []}'),
  ('elements', $json$[
    {"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "1 Introduction", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000001", "ordinal": 1, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "We study 𝑡 here. The loss is", "pdfSpans": [{"page": 1, "start": 0, "end": 1}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"},
    {"id": "el_000002", "ordinal": 2, "kind": "equation", "sectionPath": ["el_000000"], "text": "L = 𝑡 + 1 (1)", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000003", "ordinal": 3, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "Self-\nattention uses atten-\ntion weights.", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000004", "ordinal": 4, "kind": "heading", "sectionPath": [], "text": "References", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000005", "ordinal": 5, "kind": "reference_entry", "sectionPath": ["el_000004"], "text": "[1] A. Author, A paper on ResNet-50 (2020).", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}
  ]$json$),
  ('extra', $json$[{"id": "el_000006", "ordinal": 6, "kind": "paragraph", "sectionPath": ["el_000004"], "text": "Uncovered text.", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}]$json$),
  ('chunks', $json$[
    {"level":"parent","ordinal":0,"parentOrdinal":null,"kind":"text","sectionPath":["el_000000"],"contextHeader":"T › 1 Introduction","text":"We study 𝑡 here. The loss is\n\nL = 𝑡 + 1 (1)\n\nSelf-\nattention uses atten-\ntion weights.","tokenEstimate":22,"pieces":[{"elementId":"el_000001","elementStart":0,"elementEnd":29,"chunkStart":0,"chunkEnd":29},{"elementId":"el_000002","elementStart":0,"elementEnd":14,"chunkStart":31,"chunkEnd":45},{"elementId":"el_000003","elementStart":0,"elementEnd":41,"chunkStart":47,"chunkEnd":88}]},
    {"level":"child","ordinal":0,"parentOrdinal":0,"kind":"text","sectionPath":["el_000000"],"contextHeader":"T › 1 Introduction","text":"We study 𝑡 here.\n\nSelf-\nattention uses atten-\ntion weights.","tokenEstimate":15,"pieces":[{"elementId":"el_000001","elementStart":0,"elementEnd":17,"chunkStart":0,"chunkEnd":17},{"elementId":"el_000003","elementStart":0,"elementEnd":41,"chunkStart":19,"chunkEnd":60}]},
    {"level":"child","ordinal":1,"parentOrdinal":0,"kind":"equation","sectionPath":["el_000000"],"contextHeader":"T › 1 Introduction","text":"The loss is\n\nL = 𝑡 + 1 (1)","tokenEstimate":7,"pieces":[{"elementId":"el_000001","elementStart":18,"elementEnd":29,"chunkStart":0,"chunkEnd":11},{"elementId":"el_000002","elementStart":0,"elementEnd":14,"chunkStart":13,"chunkEnd":27}]},
    {"level":"child","ordinal":2,"parentOrdinal":null,"kind":"reference","sectionPath":["el_000004"],"contextHeader":"T › References","text":"[1] A. Author, A paper on ResNet-50 (2020).","tokenEstimate":11,"pieces":[{"elementId":"el_000005","elementStart":0,"elementEnd":43,"chunkStart":0,"chunkEnd":43}]}
  ]$json$),
  ('ref_elements', $json$[
    {"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "References", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"},
    {"id": "el_000001", "ordinal": 1, "kind": "reference_entry", "sectionPath": ["el_000000"], "text": "[1] A. Author, A paper (2020).", "pdfSpans": [], "boxes": [], "location": {"status": "unlocated", "confidence": 0}, "source": "pdf"}
  ]$json$),
  ('ref_chunks', $json$[
    {"level":"child","ordinal":0,"parentOrdinal":null,"kind":"reference","sectionPath":["el_000000"],"contextHeader":"T › References","text":"[1] A. Author, A paper (2020).","tokenEstimate":8,"pieces":[{"elementId":"el_000001","elementStart":0,"elementEnd":30,"chunkStart":0,"chunkEnd":30}]}
  ]$json$);

create function pg_temp.build(builder text, elements text) returns uuid language sql as $$
  select build_id from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf1'),
    builder, 'pdfjs-6.4.299/pt-v1', (select value from j where name = 'quality'), (select value from j where name = 'pages'),
    (select value from j where name = elements))
$$;
insert into j select 'extended', (select value from j where name = 'elements') || (select value from j where name = 'extra');
insert into t values ('b1', pg_temp.build('doc-v1', 'elements')), ('b2', pg_temp.build('doc-v2', 'elements')),
  ('b3', pg_temp.build('doc-v3', 'extended')), ('b4', pg_temp.build('doc-v4', 'ref_elements'));
create function pg_temp.chunk_set(build text, chunks text) returns uuid language sql as $$
  select chunk_set_id from public.insert_chunk_set((select id from t where name = build), 'chunk-v1', '{}', (select value from j where name = chunks))
$$;
insert into t values ('s1', pg_temp.chunk_set('b1', 'chunks')), ('s2', pg_temp.chunk_set('b2', 'chunks')),
  ('s3', pg_temp.chunk_set('b3', 'chunks')), ('s4', pg_temp.chunk_set('b4', 'ref_chunks'));

-- A 768-dimension embedding as JSON, and one embedding item.
create function pg_temp.vec(n integer, x double precision default 0.036) returns jsonb language sql as $$
  select jsonb_agg(x) from generate_series(1, n)
$$;
create function pg_temp.child(set_name text, ord integer, lvl text default 'child') returns uuid language sql as $$
  select c.id from public.chunks c where c.chunk_set_id = (select id from t where name = set_name) and c.level = lvl and c.ordinal = ord
$$;
create function pg_temp.item(chunk uuid, embedding jsonb default null) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('chunkId', chunk, 'embedding', coalesce(embedding, pg_temp.vec(768))))
$$;
create function pg_temp.idx(name_ text) returns uuid language sql as $$ select id from t where name = name_ $$;

-- 3. ensure_index_version: get-or-create over a ready chunk set.
insert into t select 'iv1', index_version_id from public.ensure_index_version(pg_temp.idx('s1'), 'gemini-embedding-2@768')
  where created and status = 'building' and embeddable_count = 2 and embedded_count = 0;
select pg_temp.expect((select count(*) from t where name = 'iv1') = 1, 'ensure_index_version creates a building version with 2 embeddable children (the reference is not embeddable)');
select pg_temp.expect((select index_version_id = pg_temp.idx('iv1') and not created from public.ensure_index_version(pg_temp.idx('s1'), 'gemini-embedding-2@768')),
  'a second call returns the same version (created = false)');
select pg_temp.expect((select build_id = pg_temp.idx('b1') and paper_version_id = pg_temp.idx('v1') from public.index_versions where id = pg_temp.idx('iv1')),
  'the version records its build and paper version');
select pg_temp.fails($$select * from public.ensure_index_version(gen_random_uuid(), 'gemini-embedding-2@768')$$, '23503', 'a missing chunk set is refused');
select pg_temp.fails($$select * from public.ensure_index_version(pg_temp.idx('s2'), 'unknown@768')$$, '23503', 'an unknown space is refused');

-- 4. list_missing_chunk_embeddings: embeddable children only, in order.
select pg_temp.expect((select array_agg(ordinal order by ordinal) = array[0, 1] from public.list_missing_chunk_embeddings(pg_temp.idx('iv1'), 10)),
  'the missing chunks are children 0 and 1, not the reference child 2 or the parent');
select pg_temp.expect((select count(*) = 1 from public.list_missing_chunk_embeddings(pg_temp.idx('iv1'), 1)), 'the limit applies');

-- 5. insert_chunk_embeddings: one batch, idempotent.
select pg_temp.expect((select inserted = 1 and missing = 1 from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 0)))),
  'a batch of one is stored; one embeddable child is still missing');
select pg_temp.expect((select inserted = 0 and missing = 1 from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 0), pg_temp.vec(768, 0.5)))),
  'storing it again inserts nothing and keeps the first vector');
select pg_temp.expect((select extensions.vector_dims(embedding) = 768 and embedding::text like '[0.036,0.036,%' from public.chunk_embeddings where chunk_id = pg_temp.child('s1', 0)),
  'the stored vector has 768 values, the first ones kept');
select pg_temp.expect((select array_agg(ordinal) = array[1] from public.list_missing_chunk_embeddings(pg_temp.idx('iv1'), 10)), 'only child 1 is missing now (resumable)');

-- 6. Refused batches (nothing is stored).
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 1), pg_temp.vec(767)))$$, '22023', '767 values are refused');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), jsonb_build_array(jsonb_build_object('chunkId', pg_temp.child('s1', 1), 'embedding', pg_temp.vec(767) || '"0.1"'::jsonb)))$$, '22023', 'a non-number value is refused');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 2)))$$, '23514', 'a reference chunk is refused (decision 1)');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 0, 'parent')))$$, '23514', 'a parent chunk is refused');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s2', 1)))$$, '23503', 'a chunk of another chunk set is refused');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), '[]')$$, '22023', 'an empty batch is refused');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), (select jsonb_agg(e) from generate_series(1, 101), lateral (select pg_temp.item(pg_temp.child('s1', 1))->0 as e) x))$$, '22023', 'a batch over 100 items is refused');
select pg_temp.fails($$select * from public.insert_chunk_embeddings(gen_random_uuid(), pg_temp.item(pg_temp.child('s1', 1)))$$, '23503', 'an unknown index version is refused');
select pg_temp.fails($$insert into public.chunk_embeddings (chunk_id, embedding_space_id, embedding) values (pg_temp.child('s1', 1), 'gemini-embedding-2@768', '[1,2,3]')$$, '22000', 'a direct insert of a 3-dimension vector is refused by the vector(768) column');
select pg_temp.fails($$update public.chunk_embeddings set created_at = now() where chunk_id = pg_temp.child('s1', 0)$$, '23514', 'embeddings are immutable');
select pg_temp.fails($$insert into public.chunk_embeddings (chunk_id, embedding_space_id, embedding) values (pg_temp.child('s2', 1), 'gemini-embedding-2@768', ('[' || array_to_string(array(select 0.1 from generate_series(1, 768)), ',') || ']')::extensions.vector)$$, '23514', 'a chunk whose set has no building index version cannot be embedded');
select pg_temp.expect((select count(*) = 1 from public.chunk_embeddings), 'nothing else was stored');

-- 7. Completeness: problems, validate, and the trigger.
select pg_temp.expect((select array_agg(problem) = array['child 1 has no embedding'] from public.index_version_problems(pg_temp.idx('iv1'))),
  'index_version_problems reports exactly the missing child');
select pg_temp.fails($$update public.index_versions set status = 'validating' where id = pg_temp.idx('iv1')$$, '23514', 'a direct update to validating with a missing vector is refused');
select pg_temp.fails($$update public.index_versions set status = 'ready', published_at = now() where id = pg_temp.idx('iv1')$$, '23514', 'building cannot go straight to ready');
select pg_temp.expect((select row(status, problem_count, problems) is not distinct from row('failed'::text, 1, array['child 1 has no embedding'])
  from public.validate_index_version(pg_temp.idx('iv1'))), 'validate marks an incomplete version failed and lists the problem');
select pg_temp.expect((select status = 'failed' and published_at is null from public.index_versions where id = pg_temp.idx('iv1')), 'it is stored as failed');
select pg_temp.expect((select row(status, created, embedded_count) is not distinct from row('building'::text, false, 1) from public.ensure_index_version(pg_temp.idx('s1'), 'gemini-embedding-2@768')),
  'ensure reopens a failed version as building and keeps its stored embedding');
select pg_temp.expect((select row(state) is not distinct from row('not_validated'::text) from public.publish_index_version(pg_temp.idx('iv1'), null)), 'publishing a building version is refused (not_validated)');
select pg_temp.expect((select inserted = 1 and missing = 0 from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 1)))), 'the last child is embedded');
select pg_temp.expect(not exists (select 1 from public.index_version_problems(pg_temp.idx('iv1'))), 'index_version_problems finds nothing now');
-- Deleting while building is allowed (then restored); it reappears as a problem.
delete from public.chunk_embeddings where chunk_id = pg_temp.child('s1', 1);
select pg_temp.expect((select array_agg(problem) = array['child 1 has no embedding'] from public.index_version_problems(pg_temp.idx('iv1'))), 'deleting a vector while building is allowed and detected');
select * from public.insert_chunk_embeddings(pg_temp.idx('iv1'), pg_temp.item(pg_temp.child('s1', 1))) \gset
select pg_temp.expect((select row(status, problem_count, page_count, pages_covered) is not distinct from row('validating'::text, 0, 1, 1) from public.validate_index_version(pg_temp.idx('iv1'))),
  'validate marks the complete version validating (page coverage 1 of 1)');
select pg_temp.fails($$delete from public.chunk_embeddings where chunk_id = pg_temp.child('s1', 1)$$, '23514', 'a validated version''s vectors cannot be deleted');
select pg_temp.fails($$update public.index_versions set status = 'building' where id = pg_temp.idx('iv1')$$, '23514', 'validating cannot go back to building');

-- 8. Not askable before publish; publish is compare-and-set and atomic.
select pg_temp.expect((select active_index_version_id is null and active_build_id is null and status = 'pending' from public.paper_versions where id = pg_temp.idx('v1')),
  'before publish the version has no active index (not askable) and is pending');
select pg_temp.expect((select row(state, active_index_version_id) is not distinct from row('conflict'::text, null::uuid) from public.publish_index_version(pg_temp.idx('iv1'), gen_random_uuid())),
  'publish with a stale expected pointer returns conflict');
select pg_temp.expect((select status = 'validating' from public.index_versions where id = pg_temp.idx('iv1'))
  and (select active_index_version_id is null from public.paper_versions where id = pg_temp.idx('v1')), 'a conflict changes nothing');
select pg_temp.expect((select row(state, active_index_version_id, previous_index_version_id) is not distinct from row('published'::text, pg_temp.idx('iv1'), null::uuid)
  from public.publish_index_version(pg_temp.idx('iv1'), null)), 'publish(expected null) publishes the first version');
select pg_temp.expect((select active_index_version_id = pg_temp.idx('iv1') and active_build_id = pg_temp.idx('b1') and status = 'ready'
  from public.paper_versions where id = pg_temp.idx('v1')), 'the version points at the index version and its build, and is ready (askable)');
select pg_temp.expect((select status = 'ready' and embedded_count = 2 and published_at is not null and retired_at is null from public.index_versions where id = pg_temp.idx('iv1')),
  'the index version is ready with embedded_count = 2');
select pg_temp.expect((select row(state) is not distinct from row('already_active'::text) from public.publish_index_version(pg_temp.idx('iv1'), null)), 'a duplicate publish is already_active');
select pg_temp.fails($$update public.index_versions set embedded_count = 5 where id = pg_temp.idx('iv1')$$, '23514', 'a published version is immutable');
select pg_temp.fails($$update public.index_versions set status = 'building' where id = pg_temp.idx('iv1')$$, '23514', 'ready cannot go back to building');
select pg_temp.fails($$insert into public.chunk_embeddings (chunk_id, embedding_space_id, embedding) select pg_temp.child('s1', 1), 'gemini-embedding-2@768', embedding from public.chunk_embeddings where chunk_id = pg_temp.child('s1', 0)$$, '23514', 'a ready version takes no more vectors');

-- 9. A second index version (a new build) replaces the first; the first is retired with its chunk set and build.
insert into t select 'iv2', index_version_id from public.ensure_index_version(pg_temp.idx('s2'), 'gemini-embedding-2@768');
select * from public.insert_chunk_embeddings(pg_temp.idx('iv2'), pg_temp.item(pg_temp.child('s2', 0)) || pg_temp.item(pg_temp.child('s2', 1))) \gset
select pg_temp.expect((select status = 'validating' from public.validate_index_version(pg_temp.idx('iv2'))), 'the second version validates');
select pg_temp.expect((select row(state) is not distinct from row('conflict'::text) from public.publish_index_version(pg_temp.idx('iv2'), null)), 'publishing it as if first (expected null) is a conflict');
select pg_temp.expect((select row(state, previous_index_version_id) is not distinct from row('published'::text, pg_temp.idx('iv1')) from public.publish_index_version(pg_temp.idx('iv2'), pg_temp.idx('iv1'))),
  'publishing it with expected = the first version replaces it');
select pg_temp.expect((select active_index_version_id = pg_temp.idx('iv2') and active_build_id = pg_temp.idx('b2') from public.paper_versions where id = pg_temp.idx('v1')), 'the pointers moved together');
select pg_temp.expect((select status = 'retired' and retired_at is not null from public.index_versions where id = pg_temp.idx('iv1'))
  and (select status = 'retired' from public.chunk_sets where id = pg_temp.idx('s1'))
  and (select status = 'retired' from public.document_builds where id = pg_temp.idx('b1')), 'the previous index version, chunk set and build are retired');
select pg_temp.expect((select count(*) = 1 from public.index_versions where paper_version_id = pg_temp.idx('v1') and status = 'ready'), 'exactly one ready index version');
select pg_temp.expect((select row(state) is not distinct from row('superseded'::text) from public.publish_index_version(pg_temp.idx('iv1'), pg_temp.idx('iv2'))), 'publishing the retired version again is superseded');
select pg_temp.expect((select count(*) = 2 from public.chunk_embeddings where chunk_id in (pg_temp.child('s1', 0), pg_temp.child('s1', 1))), 'the retired version keeps its vectors');

-- 10. The pointers can only name a consistent pair.
select pg_temp.fails($$update public.paper_versions set active_build_id = pg_temp.idx('b1') where id = pg_temp.idx('v1')$$, '23503', 'an active index with another build is refused');
select pg_temp.fails($$update public.paper_versions set active_build_id = null where id = pg_temp.idx('v1')$$, '23514', 'an active index without an active build is refused');
select pg_temp.fails($$update public.paper_versions set active_index_version_id = gen_random_uuid() where id = pg_temp.idx('v1')$$, '23503', 'an unknown index version is refused');
select pg_temp.fails($$delete from public.chunk_sets where id = pg_temp.idx('s2')$$, '23503', 'a chunk set with an index version cannot be deleted');
select pg_temp.fails($$insert into public.index_versions (chunk_set_id, embedding_space_id, build_id, paper_version_id, status) values (pg_temp.idx('s3'), 'gemini-embedding-2@768', pg_temp.idx('b3'), pg_temp.idx('v1'), 'ready')$$, '23514', 'an index version cannot be inserted ready');
select pg_temp.fails($$insert into public.index_versions (chunk_set_id, embedding_space_id, build_id, paper_version_id, status) values (pg_temp.idx('s3'), 'gemini-embedding-2@768', pg_temp.idx('b1'), pg_temp.idx('v1'), 'building')$$, '23503', 'an index version must name its chunk set''s build');
select pg_temp.fails($$update public.index_versions set build_id = pg_temp.idx('b3') where id = pg_temp.idx('iv2')$$, '23514', 'an index version''s build is immutable');

-- 11. Element coverage: an element in no child chunk keeps the version from validating.
insert into t select 'iv3', index_version_id from public.ensure_index_version(pg_temp.idx('s3'), 'gemini-embedding-2@768');
select * from public.insert_chunk_embeddings(pg_temp.idx('iv3'), pg_temp.item(pg_temp.child('s3', 0)) || pg_temp.item(pg_temp.child('s3', 1))) \gset
select pg_temp.expect((select row(status, problems) is not distinct from row('failed'::text, array['element el_000006 (paragraph) is in no child chunk']) from public.validate_index_version(pg_temp.idx('iv3'))),
  'a paragraph in no child chunk fails validation (element and page coverage)');
-- 12. A set with no embeddable children cannot be published.
insert into t select 'iv4', index_version_id from public.ensure_index_version(pg_temp.idx('s4'), 'gemini-embedding-2@768') where embeddable_count = 0;
select pg_temp.expect((select row(status, problems) is not distinct from row('failed'::text, array['the set has no embeddable child chunks']) from public.validate_index_version(pg_temp.idx('iv4'))),
  'a set of references only fails validation');

-- 13. The embedding budget: items, all or nothing, project-wide windows.
select pg_temp.expect(public.reserve_embedding_usage(50, 50, 1000) = 0, 'reserving 50 items in an empty minute succeeds');
select pg_temp.expect(public.reserve_embedding_usage(1, 50, 1000) between 1 and 60, 'one more item in the same minute returns the seconds to the next minute');
select pg_temp.expect((select request_count = 50 from public.ai_usage_windows where owner_id = '00000000-0000-0000-0000-000000000000' and window_kind = 'embed_minute'),
  'a refused reservation reserves nothing');
select pg_temp.expect(public.reserve_embedding_usage(20, 1000, 60) > 60, 'past the day limit it returns the seconds to the next Pacific midnight');
select pg_temp.expect((select request_count = 50 from public.ai_usage_windows where owner_id = '00000000-0000-0000-0000-000000000000' and window_kind = 'embed_day'),
  'the day window counts 50 items');
select pg_temp.expect((select count(*) = 0 from public.ai_usage_windows where owner_id <> '00000000-0000-0000-0000-000000000000'), 'no account window was touched');
select pg_temp.expect(public.reserve_ai_usage('00000000-0000-0000-0000-000000000001', 5, 60, 10, 450) = 0, 'a generation reservation still works');
select pg_temp.expect((select count(*) = 4 and bool_and(request_count = 1) from public.ai_usage_windows where window_kind not like 'embed_%'),
  'generation windows count 1 call each, apart from the embedding windows');
select pg_temp.fails($$select public.reserve_embedding_usage(0, 50, 1000)$$, '22023', 'zero items are refused');
select pg_temp.fails($$select public.reserve_embedding_usage(51, 50, 1000)$$, '22023', 'more items than the minute limit are refused');
select pg_temp.fails($$select public.reserve_embedding_usage(101, 1000, 1000)$$, '22023', 'more than 100 items are refused');
select pg_temp.fails($$insert into public.ai_usage_windows values ('00000000-0000-0000-0000-000000000000', 'bogus', now(), 1)$$, '23514', 'unknown window kinds are still refused');

-- 14. F039: defer queues the job until the retry time and gives the attempt back.
reset role;
insert into auth.users (id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set local role service_role;
insert into t select 'job', job_id from public.enqueue_ingestion_job('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select paper_id from public.paper_versions where id = pg_temp.idx('v1')),
  '2611.48001|v1|doc-v1|chunk-v1|gemini-embedding-2@768', 1, pg_temp.idx('v1'), 'embed');
create function pg_temp.claim_and_defer(retry_at timestamptz) returns public.ingestion_jobs language plpgsql as $$
declare
  token uuid := gen_random_uuid();
  claimed public.ingestion_jobs;
  deferred public.ingestion_jobs;
begin
  update public.ingestion_jobs set next_attempt_at = now() - interval '1 second' where id = pg_temp.idx('job');
  select * into strict claimed from public.claim_ingestion_step(pg_temp.idx('job'), token, 60, array['embed']);
  if claimed.attempts <> 1 then raise exception 'claim did not count an attempt'; end if;
  select * into strict deferred from public.fail_ingestion_step(pg_temp.idx('job'), token, 'defer', 'EMBEDDING_QUOTA_WAIT', retry_at);
  return deferred;
end $$;
select pg_temp.expect((select status = 'queued' and attempts = 0 and lease_token is null and last_error_code = 'EMBEDDING_QUOTA_WAIT'
  and next_attempt_at = now() + interval '10 minutes' from pg_temp.claim_and_defer(now() + interval '10 minutes')), 'defer queues the job until p_retry_at with the attempt given back');
do $$ begin for i in 1..7 loop perform pg_temp.claim_and_defer(now() + interval '1 hour'); end loop; end $$;
select pg_temp.expect((select status = 'queued' and attempts = 0 from public.ingestion_jobs where id = pg_temp.idx('job')), 'eight defers (more than max_attempts) never make the job dead');
select pg_temp.expect((select next_attempt_at = now() + interval '1 day' from pg_temp.claim_and_defer(now() + interval '3 days')), 'a defer is capped at one day');
select pg_temp.expect((select next_attempt_at = now() from pg_temp.claim_and_defer(now() - interval '1 hour')), 'a defer into the past is due now');
select pg_temp.fails($$select * from public.fail_ingestion_step(pg_temp.idx('job'), gen_random_uuid(), 'defer', 'X', null)$$, 'P0001', 'defer without a retry time is refused');
select pg_temp.expect((select count(*) = 0 from public.fail_ingestion_step(pg_temp.idx('job'), gen_random_uuid(), 'defer', 'X', now())), 'a stale token defers nothing (fencing)');
-- retry is unchanged: it counts the attempt and backs off.
update public.ingestion_jobs set next_attempt_at = now() - interval '1 second' where id = pg_temp.idx('job');
select pg_temp.expect((select attempts = 1 from public.claim_ingestion_step(pg_temp.idx('job'), '11111111-1111-4111-8111-111111111111', 60, array['embed'])), 'claim');
select pg_temp.expect((select status = 'queued' and attempts = 1 and next_attempt_at = now() + interval '1 minute'
  from public.fail_ingestion_step(pg_temp.idx('job'), '11111111-1111-4111-8111-111111111111', 'retry', 'STEP_ERROR')), 'retry still uses the attempt (2^1 × 30 s backoff)');
select pg_temp.fails($$select * from public.fail_ingestion_step(pg_temp.idx('job'), gen_random_uuid(), 'later', 'X', now())$$, 'P0001', 'unknown outcomes are refused');

rollback;
