-- T0046 behavior checks for a DISPOSABLE database only: it creates a shared paper, sources and document builds. Run
-- as the database owner after the migration. Statements run as service_role, the role the server uses. Every check
-- prints "PASS <name>" or raises an exception that stops the script. Everything runs in one transaction that is
-- rolled back at the end.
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
    raise notice 'PASS % (%)', name, sqlstate;
    return;
  end;
  raise exception 'FAIL % (accepted)', name;
end $$;

-- 0. Control: the API roles would receive new public tables by default, so the migration's revokes matter.
create table public.t0046_default_privilege_probe (x int);
select pg_temp.expect(has_table_privilege('anon', 'public.t0046_default_privilege_probe', 'select'), 'default privileges grant new tables to anon (control)');
drop table public.t0046_default_privilege_probe;

-- 1. Browser roles cannot read, write or call anything new.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select count(*) from public.document_builds', 'select count(*) from public.document_pages',
      'select count(*) from public.document_elements', 'select count(*) from public.element_relations',
      'select * from public.insert_document_build(gen_random_uuid(), gen_random_uuid(), ''doc-v1'', ''pdfjs-6.4.299/pt-v1'', ''{}'', ''[]'', ''[]'')'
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
  raise notice 'PASS anon and authenticated get insufficient_privilege on 4 tables and the function';
end $$;

create temp table t (name text primary key, id uuid);
create temp table j (name text primary key, value jsonb);
grant all on t, j to service_role;
set local role service_role;

-- A version with PDF and HTML sources, and another version with its own PDF.
insert into t select 'v1', id from public.get_or_create_paper_version('2611.46001', 1, 'Paper', '["A"]', '', '{}', null, null, '{}');
insert into t select 'v2', id from public.get_or_create_paper_version('2611.46001', 2, 'Paper', '["A"]', '', '{}', null, null, '{}');
insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url) values
  ((select id from t where name = 'v1'), 'pdf', repeat('ab', 32), 1000, 'sha256/ab/' || repeat('ab', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.46001v1'),
  ((select id from t where name = 'v1'), 'html', repeat('cd', 32), 1000, 'sha256/cd/' || repeat('cd', 32) || '.html', 'https://arxiv.org/html/2611.46001v1'),
  ((select id from t where name = 'v2'), 'pdf', repeat('ef', 32), 1000, 'sha256/ef/' || repeat('ef', 32) || '.pdf', 'https://export.arxiv.org/pdf/2611.46001v2');
insert into t select 'pdf1', id from public.source_files where paper_version_id = (select id from t where name = 'v1') and kind = 'pdf';
insert into t select 'html1', id from public.source_files where paper_version_id = (select id from t where name = 'v1') and kind = 'html';
insert into t select 'pdf2', id from public.source_files where paper_version_id = (select id from t where name = 'v2') and kind = 'pdf';

-- A two-page build as the builder sends it. Page 1 holds an astral character (U+1D461, two UTF-16 units), so its
-- offsets differ from PostgreSQL character positions; offsets are JavaScript string indices.
insert into j values
  ('pages', $json$[
    {"page": 1, "viewBox": [0, 0, 612.0001, 792], "rotation": 0, "text": "1 Introduction\nWe study 𝑡 here.\n",
     "lineBoxes": [[0, 14, 72, 690, 150, 702], [15, 32, 72, 676, 160, 688]]},
    {"page": 2, "viewBox": [0, 0, 612, 792], "rotation": 90, "text": "References\n[1] A. Author.\n",
     "lineBoxes": [[0, 10, 72, 690, 130, 702], [11, 25, 72, 676, 150, 686]]}
  ]$json$),
  ('elements', $json$[
    {"id": "el_000000", "ordinal": 0, "kind": "heading", "sectionPath": [], "text": "1 Introduction",
     "pdfSpans": [{"page": 1, "start": 0, "end": 14}], "boxes": [{"page": 1, "x0": 72, "y0": 690, "x1": 150, "y1": 702}],
     "location": {"status": "exact", "confidence": 1}, "source": "pdf"},
    {"id": "el_000001", "ordinal": 1, "kind": "paragraph", "sectionPath": ["el_000000"], "text": "We study 𝑡 here.",
     "pdfSpans": [{"page": 1, "start": 15, "end": 32}], "boxes": [{"page": 1, "x0": 72, "y0": 676, "x1": 160, "y1": 688}],
     "location": {"status": "exact", "confidence": 1}, "source": "pdf"},
    {"id": "el_000002", "ordinal": 2, "kind": "heading", "sectionPath": [], "text": "References",
     "pdfSpans": [{"page": 2, "start": 0, "end": 10}], "boxes": [{"page": 2, "x0": 72, "y0": 690, "x1": 130, "y1": 702}],
     "location": {"status": "exact", "confidence": 1}, "source": "pdf"},
    {"id": "el_000003", "ordinal": 3, "kind": "reference_entry", "sectionPath": ["el_000002"], "text": "[1] A. Author.", "label": "[1]",
     "pdfSpans": [{"page": 2, "start": 11, "end": 25}], "boxes": [{"page": 2, "x0": 72, "y0": 676, "x1": 150, "y1": 686}],
     "location": {"status": "exact", "confidence": 1}, "source": "pdf", "attrs": {"type": "reference", "schemaVersion": 1}}
  ]$json$),
  ('relations', '[{"from": "el_000001", "to": "el_000003", "kind": "cites"}]'),
  ('quality', '{"pageCount": 2, "warnings": [], "stats": {"elements": 4}}');

create function pg_temp.build(builder text, pdf text, version text, elements jsonb default null, pages jsonb default null, relations jsonb default null)
returns table (build_id uuid, status text, created boolean) language sql as $$
  select * from public.insert_document_build(
    (select id from t where name = version), (select id from t where name = pdf), builder, 'pdfjs-6.4.299/pt-v1',
    (select value from j where name = 'quality'), coalesce(pages, (select value from j where name = 'pages')),
    coalesce(elements, (select value from j where name = 'elements')), coalesce(relations, (select value from j where name = 'relations')))
$$;

-- 2. One call stores the whole build.
insert into t select 'b1', build_id from pg_temp.build('doc-v1', 'pdf1', 'v1') where created and status = 'ready';
select pg_temp.expect((select count(*) from t where name = 'b1') = 1, 'insert_document_build returns a new ready build (created = true)');
select pg_temp.expect((select count(*) from public.document_pages where build_id = (select id from t where name = 'b1')) = 2
  and (select count(*) from public.document_elements where build_id = (select id from t where name = 'b1')) = 4
  and (select count(*) from public.element_relations where build_id = (select id from t where name = 'b1')) = 1, 'the build has 2 pages, 4 elements and 1 relation');
select pg_temp.expect((select row(b.paper_version_id, b.pdf_source_id, b.html_source_id, b.builder_version, b.extractor_version, b.quality->>'pageCount')
  from public.document_builds b where b.id = (select id from t where name = 'b1'))
  is not distinct from row((select id from t where name = 'v1'), (select id from t where name = 'pdf1'), null::uuid, 'doc-v1'::text, 'pdfjs-6.4.299/pt-v1'::text, '2'::text), 'build row: version, PDF source, no HTML, versions, quality');
select pg_temp.expect((select text_sha256 from public.document_pages where build_id = (select id from t where name = 'b1') and page_number = 1)
  = 'fc7b646c9202a4d639f1f8b5b3e4e3609b140f192b3aff2f789d98a4747207ea', 'text_sha256 equals the SHA-256 of the UTF-8 text as JavaScript computes it');
select pg_temp.expect((select view_box = array[0, 0, 612.0001, 792]::double precision[] and rotation = 0 and jsonb_array_length(line_boxes) = 2
  from public.document_pages where build_id = (select id from t where name = 'b1') and page_number = 1), 'view box keeps full precision; line boxes stored');
select pg_temp.expect((select section_path = array['el_000000'] and label is null and attrs = '{}' and location_status = 'exact' and location_confidence = 1
  from public.document_elements where build_id = (select id from t where name = 'b1') and id = 'el_000001'), 'element fields: section path, defaults, location');
select pg_temp.expect((select label = '[1]' and attrs->>'type' = 'reference' and pdf_spans = '[{"page": 2, "start": 11, "end": 25}]'
  from public.document_elements where build_id = (select id from t where name = 'b1') and id = 'el_000003'), 'element fields: label, attrs, spans');
select pg_temp.expect((select string_agg(id, ',' order by ordinal) from public.document_elements where build_id = (select id from t where name = 'b1'))
  = 'el_000000,el_000001,el_000002,el_000003', 'reading order by ordinal');
-- The element text is the span of the page text in JavaScript offsets; substr() would be off by one after the astral character.
select pg_temp.expect((select substr(p.text, 16, 17) <> e.text from public.document_pages p join public.document_elements e on e.build_id = p.build_id
  where p.build_id = (select id from t where name = 'b1') and p.page_number = 1 and e.id = 'el_000001'), 'offsets are UTF-16 units, not PostgreSQL characters (documented)');

-- 3. A rerun for the same key returns the stored build and writes nothing.
select pg_temp.expect((select row(build_id, status, created) from pg_temp.build('doc-v1', 'pdf1', 'v1')) = row((select id from t where name = 'b1'), 'ready'::text, false),
  'a rerun returns the ready build (created = false)');
select pg_temp.expect((select count(*) from public.document_builds) = 1 and (select count(*) from public.document_pages) = 2
  and (select count(*) from public.document_elements) = 4, 'a rerun duplicates nothing');

-- 4. A leftover building (or failed) build for the key is deleted with its rows and rebuilt; a retired one is kept.
update public.document_builds set status = 'building' where id = (select id from t where name = 'b1');
insert into t select 'b2', build_id from pg_temp.build('doc-v1', 'pdf1', 'v1') where created and status = 'ready';
select pg_temp.expect((select id from t where name = 'b2') is distinct from (select id from t where name = 'b1')
  and not exists (select 1 from public.document_builds where id = (select id from t where name = 'b1'))
  and not exists (select 1 from public.document_pages where build_id = (select id from t where name = 'b1'))
  and not exists (select 1 from public.document_elements where build_id = (select id from t where name = 'b1'))
  and not exists (select 1 from public.element_relations where build_id = (select id from t where name = 'b1')), 'a building build is replaced, its rows deleted');
update public.document_builds set status = 'failed' where id = (select id from t where name = 'b2');
insert into t select 'b3', build_id from pg_temp.build('doc-v1', 'pdf1', 'v1') where created;
select pg_temp.expect((select count(*) from public.document_builds) = 1 and (select id from t where name = 'b3') is not null, 'a failed build is replaced');
update public.document_builds set status = 'retired' where id = (select id from t where name = 'b3');
select pg_temp.expect((select row(build_id, status, created) from pg_temp.build('doc-v1', 'pdf1', 'v1')) = row((select id from t where name = 'b3'), 'retired'::text, false),
  'a retired build is returned unchanged');
update public.document_builds set status = 'ready' where id = (select id from t where name = 'b3');

-- 5. A new builder version or another version's PDF is a separate build.
insert into t select 'b4', build_id from pg_temp.build('doc-v2', 'pdf1', 'v1') where created;
insert into t select 'b5', build_id from pg_temp.build('doc-v1', 'pdf2', 'v2') where created;
select pg_temp.expect((select count(*) from public.document_builds) = 3, 'unique per (version, builder version, PDF source)');

-- 6. One transaction: an invalid element, page or relation anywhere leaves nothing behind.
select pg_temp.fails($$select * from pg_temp.build('doc-v9', 'pdf1', 'v1', (select jsonb_set(value, '{3,kind}', '"chapter"') from j where name = 'elements'))$$, '23514', 'an unknown element kind is rejected');
select pg_temp.fails($$select * from pg_temp.build('doc-v9', 'pdf1', 'v1', null, (select jsonb_set(value, '{1,rotation}', '45') from j where name = 'pages'))$$, '23514', 'a 45° rotation is rejected');
select pg_temp.fails($$select * from pg_temp.build('doc-v9', 'pdf1', 'v1', null, null, '[{"from": "el_000001", "to": "el_000099", "kind": "cites"}]')$$, '23503', 'a relation to a missing element is rejected');
select pg_temp.fails($$select * from pg_temp.build('doc-v9', 'pdf1', 'v1', (select jsonb_set(value, '{1,id}', '"el_000007"') from j where name = 'elements'))$$, '23514', 'an ID that does not encode its ordinal is rejected');
select pg_temp.fails($$select * from pg_temp.build('doc-v9', 'pdf1', 'v1', (select value || (value->0) from j where name = 'elements'))$$, '23505', 'a duplicate element ID is rejected');
select pg_temp.expect(not exists (select 1 from public.document_builds where builder_version = 'doc-v9'), 'no partial build is left after any rejected call');

-- 7. Inputs: the PDF must be this version's PDF; shapes are checked.
select pg_temp.fails($$select * from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf2'), 'doc-v9', 'pdfjs-6.4.299/pt-v1', '{}', (select value from j where name = 'pages'), '[]')$$, '23503', 'another version''s PDF is rejected');
select pg_temp.fails($$select * from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'html1'), 'doc-v9', 'pdfjs-6.4.299/pt-v1', '{}', (select value from j where name = 'pages'), '[]')$$, '23503', 'an HTML source as the PDF is rejected');
select pg_temp.fails($$select * from pg_temp.build('doc-v9', 'pdf1', 'v1', null, '[]')$$, '22023', 'a build without pages is rejected');
select pg_temp.fails($$select * from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf1'), 'doc-v9', 'pdfjs-6.4.299/pt-v1', '[]', (select value from j where name = 'pages'), '[]')$$, '22023', 'a non-object quality is rejected');
select pg_temp.fails($$select * from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf1'), 'doc-v9', 'pdfjs-6/pt-v1', '{}', (select value from j where name = 'pages'), '[]')$$, '23514', 'a malformed extractor version is rejected');
select pg_temp.fails($$select * from public.insert_document_build((select id from t where name = 'v1'), (select id from t where name = 'pdf1'), 'Doc V1', 'pdfjs-6.4.299/pt-v1', '{}', (select value from j where name = 'pages'), '[]')$$, '23514', 'a malformed builder version is rejected');
-- Why the builder stores toStoredPageText(): jsonb (and text) cannot hold U+0000.
select pg_temp.fails($$select '"a\u0000b"'::jsonb$$, '22P05', 'U+0000 cannot be stored, so the builder replaces it with U+FFFD');

-- 8. Direct-write checks.
select pg_temp.fails($$insert into public.document_pages (build_id, page_number, view_box, rotation, text, text_sha256, line_boxes)
  values ((select id from t where name = 'b3'), 3, array[0, 0, 612]::double precision[], 0, '', repeat('a', 64), '[]')$$, '23514', 'a view box needs 4 numbers');
select pg_temp.fails($$insert into public.document_pages (build_id, page_number, view_box, rotation, text, text_sha256, line_boxes)
  values ((select id from t where name = 'b3'), 3, array[612, 0, 0, 792]::double precision[], 0, '', repeat('a', 64), '[]')$$, '23514', 'an empty view box is rejected');
select pg_temp.fails($$insert into public.document_pages (build_id, page_number, view_box, rotation, text, text_sha256, line_boxes)
  values ((select id from t where name = 'b3'), 3, array[0, 0, 612, 792]::double precision[], 0, '', 'x', '{}')$$, '23514', 'a bad hash or non-array line boxes are rejected');
select pg_temp.fails($$insert into public.element_relations (build_id, from_id, to_id, kind) values ((select id from t where name = 'b3'), 'el_000001', 'el_000001', 'cites')$$, '23514', 'a self relation is rejected');
select pg_temp.fails($$insert into public.document_elements (build_id, id, ordinal, kind, text, location_status, location_confidence, source)
  values ((select id from t where name = 'b3'), 'el_000009', 9, 'paragraph', 'x', 'exact', 1.5, 'pdf')$$, '23514', 'a confidence above 1 is rejected');

-- 9. paper_versions.active_build_id (§9.1): only a build of the same version, and an active build cannot be deleted.
update public.paper_versions set active_build_id = (select id from t where name = 'b3') where id = (select id from t where name = 'v1');
select pg_temp.expect((select active_build_id from public.paper_versions where id = (select id from t where name = 'v1')) = (select id from t where name = 'b3'), 'a version can point at its own build');
select pg_temp.fails($$update public.paper_versions set active_build_id = (select id from t where name = 'b5') where id = (select id from t where name = 'v1')$$, '23503', 'another version''s build is rejected');
select pg_temp.fails($$update public.paper_versions set active_build_id = gen_random_uuid() where id = (select id from t where name = 'v2')$$, '23503', 'a missing build is rejected');
select pg_temp.fails($$delete from public.document_builds where id = (select id from t where name = 'b3')$$, '23503', 'the active build cannot be deleted');
update public.document_builds set status = 'building' where id = (select id from t where name = 'b3');
select pg_temp.fails($$select * from pg_temp.build('doc-v1', 'pdf1', 'v1')$$, '23503', 'a rerun cannot delete a building build that a version points at');
update public.document_builds set status = 'ready' where id = (select id from t where name = 'b3');
update public.paper_versions set active_build_id = null where id = (select id from t where name = 'v1');

-- 10. Deleting a build cascades to its pages, elements and relations.
delete from public.document_builds where id = (select id from t where name = 'b3');
select pg_temp.expect(not exists (select 1 from public.document_pages where build_id = (select id from t where name = 'b3'))
  and not exists (select 1 from public.document_elements where build_id = (select id from t where name = 'b3'))
  and not exists (select 1 from public.element_relations where build_id = (select id from t where name = 'b3')), 'deleting a build deletes its rows');

reset role;
rollback;
