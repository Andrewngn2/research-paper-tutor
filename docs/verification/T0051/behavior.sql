-- T0051 behavior checks for a DISPOSABLE database only: it creates users, shared papers, builds, chunk sets, index
-- versions, library items, conversations and messages, then exercises the eleven T0051 functions, the constraints and
-- the cascades. Run as the database owner after the migration. Statements run as service_role, the role the server
-- uses, except a few direct table writes that prove the constraints. Every check prints "PASS <name>" or raises an
-- exception that stops the script. Everything runs in one transaction that is rolled back at the end.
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
create function public.t0051_default_privilege_probe() returns int language sql as 'select 1';
select pg_temp.expect(has_function_privilege('anon', 'public.t0051_default_privilege_probe()', 'execute'), 'default privileges grant new functions to anon (control)');
drop function public.t0051_default_privilege_probe();

-- 1. Browser roles can neither call the functions nor touch the tables.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select * from public.create_conversation(gen_random_uuid(), array[gen_random_uuid()], null)',
      'select * from public.list_conversations(gen_random_uuid(), 1)',
      'select * from public.get_conversation(gen_random_uuid(), gen_random_uuid())',
      'select * from public.message_view(gen_random_uuid())',
      'select * from public.list_conversation_messages(gen_random_uuid(), gen_random_uuid(), 1)',
      'select * from public.get_message(gen_random_uuid(), gen_random_uuid())',
      'select * from public.get_message_by_request(gen_random_uuid(), gen_random_uuid())',
      'select * from public.claim_message(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), ''ask'', ''standard'', ''q'', 60)',
      'select public.complete_message(gen_random_uuid(), gen_random_uuid(), ''answered'', null, ''{}'', array[gen_random_uuid()], null, null, null, null, null, 0, ''[]'')',
      'select public.finish_message(gen_random_uuid(), gen_random_uuid(), ''failed'', ''X'', 0)',
      'select * from public.load_citation_documents(array[gen_random_uuid()], ''[]'')',
      'select * from public.conversations', 'select * from public.conversation_papers', 'select * from public.messages', 'select * from public.message_citations'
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
  raise notice 'PASS anon and authenticated get insufficient_privilege on the 11 functions and the 4 tables';
end $$;

-- 2. Fixture. Users A and B. v1 (A's library, published iv1), v2 (B's library, published iv2), v3 (A's library, never
--    published), v4 (A's library, published). One small build per version (two paragraphs on two pages).
create temp table t (name text primary key, id uuid);
create temp table j (name text primary key, value jsonb);
grant all on t, j to service_role;
insert into auth.users (id) values ('a0510000-0000-4000-8000-00000000000a'), ('b0510000-0000-4000-8000-00000000000b');
insert into t values ('A', 'a0510000-0000-4000-8000-00000000000a'), ('B', 'b0510000-0000-4000-8000-00000000000b');
insert into j values
  ('pages', $json$[{"page": 1, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "1 Results\nRun A kept an effective size of 0.42.\n", "lineBoxes": [[0, 9, 72, 740, 117, 750], [10, 47, 72, 726, 300, 736]]},
    {"page": 2, "viewBox": [0, 0, 612, 792], "rotation": 0, "text": "We did not test adaptive thresholds.\n", "lineBoxes": [[0, 36, 72, 740, 252, 750]]}]$json$),
  ('elements', $json$[{"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "1 Results", "pdfSpans": [{"page": 1, "start": 0, "end": 9}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"},
    {"id": "el_000001", "ordinal": 1, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "Run A kept an effective size of 0.42.", "pdfSpans": [{"page": 1, "start": 10, "end": 47}], "boxes": [], "location": {"status": "exact", "confidence": 1}, "source": "pdf"},
    {"id": "el_000002", "ordinal": 2, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "We did not test adaptive thresholds.", "pdfSpans": [{"page": 2, "start": 0, "end": 36}], "boxes": [], "location": {"status": "exact", "confidence": 0.5}, "source": "pdf"}]$json$),
  ('chunks', $json$[{"level": "parent", "ordinal": 0, "parentOrdinal": null, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Results", "text": "Run A kept an effective size of 0.42.\n\nWe did not test adaptive thresholds.", "tokenEstimate": 20, "pieces": [{"elementId": "el_000001", "elementStart": 0, "elementEnd": 37, "chunkStart": 0, "chunkEnd": 37}, {"elementId": "el_000002", "elementStart": 0, "elementEnd": 36, "chunkStart": 39, "chunkEnd": 75}]},
    {"level": "child", "ordinal": 0, "parentOrdinal": 0, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Results", "text": "Run A kept an effective size of 0.42.", "tokenEstimate": 10, "pieces": [{"elementId": "el_000001", "elementStart": 0, "elementEnd": 37, "chunkStart": 0, "chunkEnd": 37}]},
    {"level": "child", "ordinal": 1, "parentOrdinal": 0, "kind": "text", "sectionPath": ["el_000000"], "contextHeader": "T › 1 Results", "text": "We did not test adaptive thresholds.", "tokenEstimate": 10, "pieces": [{"elementId": "el_000002", "elementStart": 0, "elementEnd": 36, "chunkStart": 0, "chunkEnd": 36}]}]$json$);
set local role service_role;

create function pg_temp.idx(name_ text) returns uuid language sql as $$ select id from t where name = name_ $$;
create function pg_temp.onehot(n integer) returns jsonb language sql as $$
  select jsonb_agg(case when g = n then 1 else 0 end order by g) from generate_series(1, 768) g
$$;
create function pg_temp.version(arxiv text, sha text) returns uuid language plpgsql as $$
declare v uuid;
begin
  select id into v from public.get_or_create_paper_version(arxiv, 1, 'Paper ' || arxiv, '["A. Author"]', '', '{}', null, null, '{}');
  insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url) values
    (v, 'pdf', repeat(sha, 32), 1000, 'sha256/' || sha || '/' || repeat(sha, 32) || '.pdf', 'https://export.arxiv.org/pdf/' || arxiv || 'v1');
  return v;
end $$;
create function pg_temp.index(v uuid, publish boolean) returns uuid language plpgsql as $$
declare b uuid; s uuid; iv uuid; c record;
begin
  select build_id into b from public.insert_document_build(v, (select sf.id from public.source_files sf where sf.paper_version_id = v and sf.kind = 'pdf'),
    'doc-v1', 'pdfjs-6.4.299/pt-v1', '{"pageCount": 2, "warnings": []}', (select value from j where name = 'pages'), (select value from j where name = 'elements'));
  select chunk_set_id into s from public.insert_chunk_set(b, 'chunk-v1', '{}', (select value from j where name = 'chunks'));
  select index_version_id into iv from public.ensure_index_version(s, 'gemini-embedding-2@768');
  for c in select ch.id, ch.ordinal from public.chunks ch where ch.chunk_set_id = s and ch.level = 'child' loop
    perform public.insert_chunk_embeddings(iv, jsonb_build_array(jsonb_build_object('chunkId', c.id, 'embedding', pg_temp.onehot(c.ordinal + 1))));
  end loop;
  if (select status from public.validate_index_version(iv)) <> 'validating' then raise exception 'fixture index did not validate'; end if;
  if publish and (select state from public.publish_index_version(iv, null)) <> 'published' then raise exception 'fixture index did not publish'; end if;
  return iv;
end $$;
create function pg_temp.build_of(iv text) returns uuid language sql as $$ select build_id from public.index_versions where id = pg_temp.idx(iv) $$;

insert into t values ('v1', pg_temp.version('2611.51001', 'b1')), ('v2', pg_temp.version('2611.51002', 'b2')),
  ('v3', pg_temp.version('2611.51003', 'b3')), ('v4', pg_temp.version('2611.51004', 'b4'));
insert into t values ('iv1', pg_temp.index(pg_temp.idx('v1'), true)), ('iv2', pg_temp.index(pg_temp.idx('v2'), true)),
  ('iv3', pg_temp.index(pg_temp.idx('v3'), false)), ('iv4', pg_temp.index(pg_temp.idx('v4'), true));
select * from public.add_library_item(pg_temp.idx('A'), pg_temp.idx('v1')) \gset
select * from public.add_library_item(pg_temp.idx('B'), pg_temp.idx('v2')) \gset
select * from public.add_library_item(pg_temp.idx('A'), pg_temp.idx('v3')) \gset
select * from public.add_library_item(pg_temp.idx('A'), pg_temp.idx('v4')) \gset
select pg_temp.expect(true, 'fixture: 4 versions, 3 published, A has v1 v3 v4, B has v2');

-- 3. create_conversation.
insert into t select 'c1', id from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v4'), pg_temp.idx('v1')], 'Two papers');
select pg_temp.expect((select paper_version_ids = array[pg_temp.idx('v4'), pg_temp.idx('v1')] and title = 'Two papers'
  from public.get_conversation(pg_temp.idx('A'), pg_temp.idx('c1'))), 'create: A''s conversation over v4, v1 keeps the given order and title');
select pg_temp.expect((select array_agg(position order by position) = array[0, 1]::smallint[] from public.conversation_papers where conversation_id = pg_temp.idx('c1')),
  'create: positions 0 and 1');
select pg_temp.expect(not exists (select 1 from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v2')], null)), 'create: B''s paper gives no row');
select pg_temp.expect(not exists (select 1 from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v1'), pg_temp.idx('v2')], null)), 'create: one paper outside the library gives no row');
select pg_temp.expect(not exists (select 1 from public.create_conversation(pg_temp.idx('B'), array[pg_temp.idx('v1')], null)), 'create: B cannot use A''s paper');
select pg_temp.expect((select count(*) = 1 from public.conversations), 'create: the refused calls inserted nothing');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), '{}', null)$$, '22023', 'create: no papers is refused');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), null, null)$$, '22023', 'create: null papers is refused');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v1'), pg_temp.idx('v1')], null)$$, '22023', 'create: duplicates are refused');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v1'), null], null)$$, '22023', 'create: a null element is refused');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), array(select gen_random_uuid() from generate_series(1, 6)), null)$$, '22023', 'create: six papers are refused');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v1')], repeat('x', 201))$$, '23514', 'create: a 201-character title is refused');
select pg_temp.fails($$select * from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v1')], '')$$, '23514', 'create: an empty title is refused');
insert into t select 'c2', id from public.create_conversation(pg_temp.idx('A'), array[pg_temp.idx('v3')], null);
insert into t select 'cB', id from public.create_conversation(pg_temp.idx('B'), array[pg_temp.idx('v2')], 'B''s');

-- 4. Composite foreign keys: papers come from the owner's library; rows belong to the conversation's owner.
reset role;
select pg_temp.fails($$insert into public.conversation_papers values (pg_temp.idx('c2'), pg_temp.idx('A'), pg_temp.idx('v2'), 1)$$, '23503', 'a conversation paper outside the owner''s library is refused (library_items FK)');
select pg_temp.fails($$insert into public.conversation_papers values (pg_temp.idx('c2'), pg_temp.idx('B'), pg_temp.idx('v2'), 1)$$, '23503', 'a conversation paper of another user is refused (conversation owner FK)');
select pg_temp.fails($$insert into public.conversation_papers values (pg_temp.idx('c1'), pg_temp.idx('A'), pg_temp.idx('v3'), 1)$$, '23505', 'a second paper at one position is refused');
select pg_temp.fails($$insert into public.conversation_papers values (pg_temp.idx('c1'), pg_temp.idx('A'), pg_temp.idx('v3'), 5)$$, '23514', 'a sixth position is refused');
select pg_temp.fails($$insert into public.messages (conversation_id, user_id, request_id, ordinal, mode, depth, question, lease_expires_at)
  values (pg_temp.idx('c1'), pg_temp.idx('B'), gen_random_uuid(), 1, 'ask', 'standard', 'q', now() + interval '1 minute')$$, '23503', 'a message of B in A''s conversation is refused');
set local role service_role;

-- 5. Reads are owner-scoped.
select pg_temp.expect(not exists (select 1 from public.get_conversation(pg_temp.idx('B'), pg_temp.idx('c1'))), 'get_conversation: B gets nothing for A''s conversation');
select pg_temp.expect((select array_agg(id order by id) = (select array_agg(x order by x) from unnest(array[pg_temp.idx('c1'), pg_temp.idx('c2')]) x)
  from public.list_conversations(pg_temp.idx('A'), 50)), 'list_conversations: A sees c1 and c2 only');
select pg_temp.expect((select array_agg(id) = array[pg_temp.idx('c2')] from public.list_conversations(pg_temp.idx('A'), 50, pg_temp.idx('v3'))),
  'list_conversations: the v3 filter keeps c2');
select pg_temp.expect(not exists (select 1 from public.list_conversations(pg_temp.idx('A'), 50, pg_temp.idx('v2'))), 'list_conversations: A filtered by B''s paper sees nothing');

-- 6. claim_message.
create temp table claims (name text primary key, id uuid, created boolean, ordinal integer, status text, conversation_id uuid);
grant all on claims to service_role;
insert into t values ('r1', 'f0510000-0000-4000-8000-000000000001'), ('r2', 'f0510000-0000-4000-8000-000000000002'),
  ('r3', 'f0510000-0000-4000-8000-000000000003'), ('r4', 'f0510000-0000-4000-8000-000000000004');
insert into claims select 'm1', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), pg_temp.idx('r1'), 'ask', 'standard', 'What size did run A keep?', 120);
select pg_temp.expect((select created and ordinal = 1 and status = 'pending' from claims where name = 'm1'), 'claim: a new request is created pending with ordinal 1');
select pg_temp.expect((select lease_expires_at between now() + interval '119 seconds' and now() + interval '121 seconds' and completed_at is null
  from public.messages where id = (select id from claims where name = 'm1')), 'claim: the lease is now() + 120 s and completed_at is null');
select pg_temp.expect((select updated_at = now() from public.conversations where id = pg_temp.idx('c1')), 'claim: the conversation''s updated_at moves');
insert into claims select 'm1again', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), pg_temp.idx('r1'), 'ask', 'standard', 'What size did run A keep?', 120);
select pg_temp.expect((select not created and id = (select id from claims where name = 'm1') from claims where name = 'm1again'), 'claim: the same request ID returns the same message, created = false');
select pg_temp.expect((select count(*) = 1 from public.messages where request_id = pg_temp.idx('r1')), 'claim: no second row for the same request ID');
insert into claims select 'm1other', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c2'), pg_temp.idx('r1'), 'ask', 'standard', 'Another question', 120);
select pg_temp.expect((select not created and conversation_id = pg_temp.idx('c1') from claims where name = 'm1other'),
  'claim: the same request ID in another conversation returns the original (in c1), which the application refuses');
insert into claims select 'm2', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), pg_temp.idx('r2'), 'ask', 'brief', 'Was the threshold tested?', 120);
select pg_temp.expect((select created and ordinal = 2 from claims where name = 'm2'), 'claim: the next request gets ordinal 2');
select pg_temp.expect(not exists (select 1 from public.claim_message(pg_temp.idx('B'), pg_temp.idx('c1'), pg_temp.idx('r3'), 'ask', 'standard', 'q', 60)),
  'claim: B gets no row in A''s conversation');
select pg_temp.expect(not exists (select 1 from public.messages where request_id = pg_temp.idx('r3')), 'claim: and nothing is inserted');
insert into claims select 'mB', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('B'), pg_temp.idx('cB'), pg_temp.idx('r1'), 'ask', 'standard', 'B asks', 60);
select pg_temp.expect((select created and ordinal = 1 and id <> (select id from claims where name = 'm1') from claims where name = 'mB'),
  'claim: request IDs are per account: B''s r1 is B''s own new message');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), null, 'ask', 'standard', 'q', 60)$$, '22023', 'claim: a null request ID is refused');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), gen_random_uuid(), 'ask', 'standard', 'q', 0)$$, '22023', 'claim: lease 0 is refused');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), gen_random_uuid(), 'ask', 'standard', 'q', 901)$$, '22023', 'claim: lease 901 is refused');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), gen_random_uuid(), 'shout', 'standard', 'q', 60)$$, '23514', 'claim: an unknown mode is refused');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), gen_random_uuid(), 'ask', 'huge', 'q', 60)$$, '23514', 'claim: an unknown depth is refused');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), gen_random_uuid(), 'ask', 'standard', repeat('q', 2001), 60)$$, '23514', 'claim: a 2,001-character question is refused');
select pg_temp.fails($$select * from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), gen_random_uuid(), 'ask', 'standard', '', 60)$$, '23514', 'claim: an empty question is refused');

-- 7. Lookup and history reads.
select pg_temp.expect((select id = (select id from claims where name = 'm1') from public.get_message_by_request(pg_temp.idx('A'), pg_temp.idx('r1'))), 'get_message_by_request: A''s r1');
select pg_temp.expect((select id = (select id from claims where name = 'mB') from public.get_message_by_request(pg_temp.idx('B'), pg_temp.idx('r1'))), 'get_message_by_request: B''s r1 is B''s');
select pg_temp.expect(not exists (select 1 from public.get_message(pg_temp.idx('B'), (select id from claims where name = 'm1'))), 'get_message: B gets nothing for A''s message');
select pg_temp.expect((select array_agg(ordinal order by n) = array[2, 1] from (select ordinal, row_number() over () as n from public.list_conversation_messages(pg_temp.idx('A'), pg_temp.idx('c1'), 10)) x),
  'list_conversation_messages: newest first');
select pg_temp.expect((select array_agg(ordinal) = array[1] from public.list_conversation_messages(pg_temp.idx('A'), pg_temp.idx('c1'), 10, 2)), 'list_conversation_messages: before ordinal 2');
select pg_temp.expect((select count(*) = 1 from public.list_conversation_messages(pg_temp.idx('A'), pg_temp.idx('c1'), 1)), 'list_conversation_messages: the limit applies');
select pg_temp.expect(not exists (select 1 from public.list_conversation_messages(pg_temp.idx('B'), pg_temp.idx('c1'), 10)), 'list_conversation_messages: B sees nothing of A''s conversation');

-- 8. complete_message.
insert into j values ('anchor', $json$
  {"type": "pdf_text", "schemaVersion": 1, "paperVersionId": "00000000-0000-4000-8000-000000000000", "pdfSha256": "b1", "extractorVersion": "pdfjs-6.4.299/pt-v1",
   "segments": [{"page": 1, "start": 10, "end": 47, "quads": [[72, 726, 300, 736]]}], "exact": "Run A kept an effective size of 0.42.", "prefix": "1results", "suffix": ""}$json$);
create function pg_temp.answer(m uuid, outcome text default 'answered') returns jsonb language sql as $$
  select jsonb_build_object('id', m, 'outcome', outcome, 'blocks', jsonb_build_array(jsonb_build_object('type', 'paper_claim', 'text', 'Run A kept 0.42.', 'citations', '[]'::jsonb)))
$$;
create function pg_temp.citations(pv uuid, build uuid) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('blockIndex', 0, 'citationIndex', 0, 'evidenceId', 'E1', 'paperVersionId', pv, 'buildId', build, 'elementIds', jsonb_build_array('el_000001'),
      'quote', 'run A kept an effective size of 0.42', 'page', 1, 'pdfAnchor', (select value from j where name = 'anchor'), 'status', 'verified'),
    jsonb_build_object('blockIndex', 0, 'citationIndex', 1, 'evidenceId', 'E9', 'elementIds', '[]'::jsonb, 'quote', 'an invented quote', 'status', 'rejected', 'reason', 'unknown_id'),
    jsonb_build_object('blockIndex', 1, 'citationIndex', 0, 'evidenceId', 'E2', 'paperVersionId', pv, 'buildId', build, 'elementIds', jsonb_build_array('el_000002'),
      'quote', 'We did not test adaptive thresholds', 'status', 'element_only'))
$$;
create function pg_temp.complete(user_name text, m uuid, ivs uuid[], citations jsonb) returns boolean language sql as $$
  select public.complete_message(pg_temp.idx(user_name), m, 'answered', null, pg_temp.answer(m), ivs, '[{"id": "E1"}]', '{"configVersion": "retrieval-v1"}',
    'gemini-test', 'sha256:0123456789abcdef', '{"generationCalls": 1}', 1234, citations)
$$;
select pg_temp.expect(not pg_temp.complete('B', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], pg_temp.citations(pg_temp.idx('v1'), pg_temp.build_of('iv1'))),
  'complete: B cannot complete A''s message (false)');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv2')], '[]')$$, '22023',
  'complete: an index version of a paper outside the conversation (B''s iv2) is refused');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], pg_temp.citations(pg_temp.idx('v2'), pg_temp.build_of('iv2')))$$, '22023',
  'complete: an accepted citation of a paper outside the answer''s index versions is refused');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], pg_temp.citations(pg_temp.idx('v1'), pg_temp.build_of('iv4')))$$, '23503',
  'complete: a citation whose build is not the cited version''s build is refused (composite FK)');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], jsonb_build_array((pg_temp.citations(pg_temp.idx('v1'), pg_temp.build_of('iv1'))->0) - 'pdfAnchor'))$$, '23514',
  'complete: a verified citation without an anchor is refused');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], jsonb_build_array((pg_temp.citations(pg_temp.idx('v1'), pg_temp.build_of('iv1'))->1) - 'reason'))$$, '23514',
  'complete: a rejected citation without a reason is refused');
select pg_temp.fails($$select public.complete_message(pg_temp.idx('A'), (select id from claims where name = 'm1'), 'answered', null, pg_temp.answer(gen_random_uuid()), array[pg_temp.idx('iv1')], null, null, null, null, null, 0, '[]')$$, '23514',
  'complete: an answer whose id is not the message''s is refused');
select pg_temp.fails($$select public.complete_message(pg_temp.idx('A'), (select id from claims where name = 'm1'), 'partial', null, pg_temp.answer((select id from claims where name = 'm1')), array[pg_temp.idx('iv1')], null, null, null, null, null, 0, '[]')$$, '23514',
  'complete: an outcome that differs from the answer''s is refused');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), '{}', '[]')$$, '22023', 'complete: no index versions is refused');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], '{}')$$, '22023', 'complete: citations that are not an array are refused');
select pg_temp.fails($$select pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], (select jsonb_agg(pg_temp.citations(pg_temp.idx('v1'), pg_temp.build_of('iv1'))->1) from generate_series(1, 401)))$$, '22023', 'complete: 401 citations are refused');
select pg_temp.expect((select status = 'pending' and answer is null from public.messages where id = (select id from claims where name = 'm1')) and not exists (select 1 from public.message_citations),
  'complete: every refused call left the message pending with no citations (one transaction)');
select pg_temp.expect(pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], pg_temp.citations(pg_temp.idx('v1'), pg_temp.build_of('iv1'))),
  'complete: A completes m1 (true)');
select pg_temp.expect((select status = 'complete' and outcome = 'answered' and lease_expires_at is null and completed_at = now() and index_version_ids = array[pg_temp.idx('iv1')]
    and latency_ms = 1234 and model = 'gemini-test' and prompt_version = 'sha256:0123456789abcdef' and usage = '{"generationCalls": 1}'
  from public.messages where id = (select id from claims where name = 'm1')), 'complete: the row is complete with its scope, model, prompt version, usage and latency');
select pg_temp.expect((select array_agg(row(ordinal, block_index, citation_index, evidence_id, status, reason, page, pdf_anchor is not null, element_ids)::text order by ordinal) = array[
    row(0, 0, 0, 'E1', 'verified', null::text, 1, true, array['el_000001'])::text, row(1, 0, 1, 'E9', 'rejected', 'unknown_id', null::integer, false, '{}'::text[])::text,
    row(2, 1, 0, 'E2', 'element_only', null::text, null::integer, false, array['el_000002'])::text]
  from public.message_citations where message_id = (select id from claims where name = 'm1')), 'complete: three citation rows in answer order with element refs, anchor and statuses');
select pg_temp.expect((select build_id = pg_temp.build_of('iv1') and paper_version_id = pg_temp.idx('v1') from public.message_citations where evidence_id = 'E1'), 'complete: the verified citation keeps its build and version');
select pg_temp.expect(not pg_temp.complete('A', (select id from claims where name = 'm1'), array[pg_temp.idx('iv1')], '[]'), 'complete: a second completion is refused (false)');
select pg_temp.expect((select status = 'complete' and error_code is null from public.get_message(pg_temp.idx('A'), (select id from claims where name = 'm1'))), 'get_message: the completed message reads complete');

-- 9. finish_message.
select pg_temp.expect(not public.finish_message(pg_temp.idx('B'), (select id from claims where name = 'm2'), 'cancelled', 'CANCELLED', 5), 'finish: B cannot finish A''s message');
select pg_temp.fails($$select public.finish_message(pg_temp.idx('A'), (select id from claims where name = 'm2'), 'complete', 'X', 5)$$, '22023', 'finish: status complete is refused');
select pg_temp.fails($$select public.finish_message(pg_temp.idx('A'), (select id from claims where name = 'm2'), 'failed', null, 5)$$, '23514', 'finish: a failure without a code is refused');
select pg_temp.fails($$select public.finish_message(pg_temp.idx('A'), (select id from claims where name = 'm2'), 'failed', 'lowercase', 5)$$, '23514', 'finish: a code that is not UPPER_SNAKE is refused');
select pg_temp.expect(public.finish_message(pg_temp.idx('A'), (select id from claims where name = 'm2'), 'cancelled', 'CANCELLED', 5), 'finish: A cancels m2');
select pg_temp.expect((select status = 'cancelled' and error_code = 'CANCELLED' and lease_expires_at is null and completed_at is not null and answer is null
  from public.messages where id = (select id from claims where name = 'm2')), 'finish: the cancellation is recorded with no answer and no lease');
select pg_temp.expect(not public.finish_message(pg_temp.idx('A'), (select id from claims where name = 'm2'), 'failed', 'X', 5), 'finish: an ended message cannot be finished again');
select pg_temp.expect(not public.finish_message(pg_temp.idx('A'), (select id from claims where name = 'm1'), 'failed', 'X', 5), 'finish: a complete message cannot be failed');
select pg_temp.expect(not pg_temp.complete('A', (select id from claims where name = 'm2'), array[pg_temp.idx('iv1')], '[]'), 'complete: a cancelled message cannot be completed');

-- 10. An expired lease: reads report failed/INTERRUPTED, completion is refused, and a repeated claim writes it failed.
insert into claims select 'm3', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), pg_temp.idx('r3'), 'ask', 'standard', 'Interrupted question', 60);
reset role;
update public.messages set lease_expires_at = now() - interval '1 second' where id = (select id from claims where name = 'm3');
set local role service_role;
select pg_temp.expect((select status = 'failed' and error_code = 'INTERRUPTED' and lease_expires_at is null and completed_at = now() - interval '1 second'
  from public.get_message(pg_temp.idx('A'), (select id from claims where name = 'm3'))), 'expired lease: get_message reports failed INTERRUPTED with no lease');
select pg_temp.expect((select status = 'failed' from public.get_message_by_request(pg_temp.idx('A'), pg_temp.idx('r3'))), 'expired lease: get_message_by_request agrees');
select pg_temp.expect((select status = 'failed' from public.list_conversation_messages(pg_temp.idx('A'), pg_temp.idx('c1'), 1)), 'expired lease: history agrees');
select pg_temp.expect((select status = 'pending' from public.messages where id = (select id from claims where name = 'm3')), 'expired lease: the stored row is still pending until written');
select pg_temp.expect(not pg_temp.complete('A', (select id from claims where name = 'm3'), array[pg_temp.idx('iv1')], '[]'), 'expired lease: completion is refused (false)');
insert into claims select 'm3again', id, created, ordinal, status, conversation_id from public.claim_message(pg_temp.idx('A'), pg_temp.idx('c1'), pg_temp.idx('r3'), 'ask', 'standard', 'Interrupted question', 60);
select pg_temp.expect((select not created and status = 'failed' and id = (select id from claims where name = 'm3') from claims where name = 'm3again'), 'expired lease: a repeated claim returns the same message as failed, not a new one');
select pg_temp.expect((select status = 'failed' and error_code = 'INTERRUPTED' and lease_expires_at is null from public.messages where id = (select id from claims where name = 'm3')),
  'expired lease: the repeated claim wrote the row failed INTERRUPTED');
select pg_temp.expect(not exists (select 1 from public.messages where status = 'pending' and lease_expires_at <= now()), 'no stored row is pending with an expired lease after the claim');

-- 11. Direct writes that break the lifecycle are refused by the checks.
reset role;
select pg_temp.fails($$update public.messages set status = 'complete' where id = (select id from claims where name = 'm2')$$, '23514', 'check: complete without an answer is refused');
select pg_temp.fails($$update public.messages set status = 'pending' where id = (select id from claims where name = 'm2')$$, '23514', 'check: pending without a lease is refused');
select pg_temp.fails($$update public.messages set error_code = null where id = (select id from claims where name = 'm2')$$, '23514', 'check: cancelled without a code is refused');
select pg_temp.fails($$update public.messages set warning = 'unverified_claims' where id = (select id from claims where name = 'm2')$$, '23514', 'check: a warning on a cancelled message is refused');
select pg_temp.fails($$update public.messages set index_version_ids = '{}' where id = (select id from claims where name = 'm1')$$, '23514', 'check: a complete message without index versions is refused');
select pg_temp.fails($$update public.messages set ordinal = 1 where id = (select id from claims where name = 'm2')$$, '23505', 'unique: two messages with one ordinal are refused');
select pg_temp.fails($$update public.messages set request_id = pg_temp.idx('r1') where id = (select id from claims where name = 'm2')$$, '23505', 'unique: two messages of one account with one request ID are refused');
set local role service_role;

-- 12. load_citation_documents.
select pg_temp.expect((select count(*) = 1 and bool_and(build_id = pg_temp.build_of('iv1') and paper_version_id = pg_temp.idx('v1') and pdf_sha256 = repeat('b1', 32)
    and extractor_version = 'pdfjs-6.4.299/pt-v1' and arxiv_id = '2611.51001' and title = 'Paper 2611.51001' and authors = '["A. Author"]')
  from public.load_citation_documents(array[pg_temp.idx('iv1')], jsonb_build_array(jsonb_build_object('buildId', pg_temp.build_of('iv1'), 'elementIds', jsonb_build_array('el_000001'))))),
  'load: one build with its identity, PDF hash and paper metadata');
select pg_temp.expect((select jsonb_array_length(elements) = 1 and elements->0->>'id' = 'el_000001' and elements->0->'location' = '{"status": "exact", "confidence": 1}'
    and elements->0->'pdfSpans' = '[{"page": 1, "start": 10, "end": 47}]' and not (elements->0 ? 'latex') and not (elements->0 ? 'attrs')
    and jsonb_array_length(pages) = 1 and pages->0->>'page' = '1' and pages->0->'lineBoxes' = '[[0, 9, 72, 740, 117, 750], [10, 47, 72, 726, 300, 736]]'
    and pages->0->'viewBox' = '[0, 0, 612, 792]' and pages->0->>'text' = E'1 Results\nRun A kept an effective size of 0.42.\n'
  from public.load_citation_documents(array[pg_temp.idx('iv1')], jsonb_build_array(jsonb_build_object('buildId', pg_temp.build_of('iv1'), 'elementIds', jsonb_build_array('el_000001'))))),
  'load: only the requested element (contract shape, nulls stripped) and only the page its span touches (text, view box, line boxes)');
select pg_temp.expect((select jsonb_array_length(elements) = 2 and jsonb_array_length(pages) = 2 and (elements->1->'location'->>'confidence')::numeric = 0.5
  from public.load_citation_documents(array[pg_temp.idx('iv1')], jsonb_build_array(jsonb_build_object('buildId', pg_temp.build_of('iv1'), 'elementIds', jsonb_build_array('el_000002', 'el_000001', 'el_999999'))))),
  'load: two elements in reading order on two pages; an unknown element ID is ignored');
select pg_temp.expect(not exists (select 1 from public.load_citation_documents(array[pg_temp.idx('iv1')], jsonb_build_array(jsonb_build_object('buildId', pg_temp.build_of('iv2'), 'elementIds', jsonb_build_array('el_000001'))))),
  'load: a build outside the given index versions (B''s) returns nothing');
select pg_temp.expect((select count(*) = 2 from public.load_citation_documents(array[pg_temp.idx('iv1'), pg_temp.idx('iv4')], jsonb_build_array(
    jsonb_build_object('buildId', pg_temp.build_of('iv1'), 'elementIds', jsonb_build_array('el_000001')),
    jsonb_build_object('buildId', pg_temp.build_of('iv4'), 'elementIds', jsonb_build_array('el_000002'))))), 'load: two builds of two index versions');
select pg_temp.fails($$select * from public.load_citation_documents('{}', '[]')$$, '22023', 'load: no index versions is refused');
select pg_temp.fails($$select * from public.load_citation_documents(array[pg_temp.idx('iv1')], '[]')$$, '22023', 'load: no builds is refused');
select pg_temp.fails($$select * from public.load_citation_documents(array[pg_temp.idx('iv1')], jsonb_build_array(jsonb_build_object('buildId', pg_temp.build_of('iv1'), 'elementIds', '[]'::jsonb)))$$, '22023', 'load: a build with no elements is refused');
select pg_temp.fails($$select * from public.load_citation_documents(array[pg_temp.idx('iv1')], (select jsonb_agg(jsonb_build_object('buildId', pg_temp.build_of('iv1'), 'elementIds', jsonb_build_array('el_000001'))) from generate_series(1, 6)))$$, '22023', 'load: six builds are refused');

-- 13. Cascades. (That a cited build cannot be deleted is the no-action foreign key message_citations_build_fkey,
--     listed by verify.sql 4; a build is also held by its index versions and chunk sets, so a delete here would be
--     refused by those first.)
reset role;
delete from public.library_items where user_id = pg_temp.idx('A') and paper_version_id = pg_temp.idx('v4');
select pg_temp.expect((select paper_version_ids = array[pg_temp.idx('v1')] from public.get_conversation(pg_temp.idx('A'), pg_temp.idx('c1'))),
  'removing v4 from A''s library removes it from A''s conversation; the conversation stays');
select pg_temp.expect((select count(*) = 3 from public.messages where conversation_id = pg_temp.idx('c1')) and (select count(*) = 3 from public.message_citations),
  'and the conversation''s messages and citations stay');
delete from auth.users where id = pg_temp.idx('A');
select pg_temp.expect(not exists (select 1 from public.conversations where user_id = pg_temp.idx('A')) and not exists (select 1 from public.messages where user_id = pg_temp.idx('A'))
  and not exists (select 1 from public.message_citations) and not exists (select 1 from public.conversation_papers where user_id = pg_temp.idx('A')),
  'deleting user A deletes A''s conversations, papers, messages and citations');
select pg_temp.expect((select count(*) = 1 from public.conversations where user_id = pg_temp.idx('B')) and (select count(*) = 1 from public.messages where user_id = pg_temp.idx('B')),
  'B''s conversation and message are untouched');
select pg_temp.expect((select count(*) = 4 from public.paper_versions where title like 'Paper 2611.5100%'), 'shared paper rows are not deleted with a user');

rollback;
