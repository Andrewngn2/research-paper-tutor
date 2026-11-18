-- T0046 (Milestone 16, plan §5.4 build_pdf, §5.6, §7.3, §9.1): the canonical document of a paper version. One
-- immutable build per (version, builder version, PDF source), its pages (page text stream and line boxes) and its
-- elements (paragraphs, headings, equations, captions, references, ...) with exact PDF spans, plus element relations.
--
-- These tables are shared and public-derived like papers and source_files (T0042): they hold no user identifiers.
-- As with every other table, browser roles have no direct access; server code uses the service role. A build is
-- written in one transaction by insert_document_build(), so a reader never sees a partial build.
--
-- Offsets: pdf_spans start/end and line box offsets are UTF-16 code-unit offsets into document_pages.text (JavaScript
-- string indices, plan §7.3), not PostgreSQL character positions. Slice them in application code, not with substr().

-- A build's PDF source must be a source of the same version (composite foreign key below).
alter table public.source_files add constraint source_files_id_version_key unique (id, paper_version_id);

create table public.document_builds (
  id uuid primary key default gen_random_uuid(),
  paper_version_id uuid not null references public.paper_versions(id),
  pdf_source_id uuid not null,
  -- Phase 2 (build_html); null for a PDF-only build.
  html_source_id uuid,
  -- 'doc-v1'
  builder_version text not null check (builder_version ~ '^[a-z][a-z0-9-]{0,31}$'),
  -- 'pdfjs-6.4.299/pt-v1', the same pattern as ExtractorVersionSchema in src/lib/research/contracts.ts.
  extractor_version text not null check (extractor_version ~ '^pdfjs-\d+\.\d+\.\d+/pt-v[1-9]\d*$'),
  status text not null check (status in ('building', 'ready', 'failed', 'retired')),
  -- BuildQualitySchema: pageCount, warnings, stats (and the alignment fractions in Phase 2).
  quality jsonb not null default '{}' check (jsonb_typeof(quality) = 'object' and octet_length(quality::text) <= 100000),
  created_at timestamptz not null default now(),
  constraint document_builds_key unique (paper_version_id, builder_version, pdf_source_id),
  -- Lets paper_versions.active_build_id prove that the build belongs to that version.
  constraint document_builds_id_version_key unique (id, paper_version_id),
  constraint document_builds_pdf_source_fkey foreign key (pdf_source_id, paper_version_id)
    references public.source_files(id, paper_version_id),
  constraint document_builds_html_source_fkey foreign key (html_source_id, paper_version_id)
    references public.source_files(id, paper_version_id)
);

create table public.document_pages (
  build_id uuid not null references public.document_builds(id) on delete cascade,
  page_number integer not null check (page_number > 0),
  -- pdf.js page.view in PDF user space. double precision keeps pdf.js's numbers exactly (the plan sketch said real).
  view_box double precision[] not null check (
    array_ndims(view_box) = 1 and cardinality(view_box) = 4 and array_position(view_box, null) is null
    and view_box[1] < view_box[3] and view_box[2] < view_box[4]
  ),
  rotation integer not null check (rotation in (0, 90, 180, 270)),
  -- The page text stream (§7.3) in its stored form (toStoredPageText in src/lib/anchors/page-text.ts).
  text text not null check (char_length(text) <= 2000000),
  -- SHA-256 of the UTF-8 text, set by insert_document_build().
  text_sha256 text not null check (text_sha256 ~ '^[a-f0-9]{64}$'),
  -- [[start, end, x0, y0, x1, y1], ...] in PDF user space.
  line_boxes jsonb not null check (jsonb_typeof(line_boxes) = 'array'),
  constraint document_pages_pkey primary key (build_id, page_number)
);

create table public.document_elements (
  build_id uuid not null references public.document_builds(id) on delete cascade,
  -- The reading-order ordinal, stable within a build (§5.6).
  id text not null check (id ~ '^el_[0-9]{6}$'),
  ordinal integer not null check (ordinal between 0 and 999999),
  kind text not null check (kind in ('title', 'author_block', 'abstract', 'heading', 'paragraph', 'list_item',
    'equation', 'figure', 'figure_caption', 'table', 'table_caption', 'footnote', 'reference_entry',
    'theorem_like', 'algorithm', 'other')),
  -- Heading element IDs, outermost first.
  section_path text[] not null default '{}' check (cardinality(section_path) <= 20),
  text text not null check (char_length(text) <= 2000000),
  latex text,
  -- '(3)', 'Table 2', 'Figure 1', '[12]'
  label text check (label is null or char_length(label) between 1 and 200),
  html_ref text check (html_ref is null or char_length(html_ref) between 1 and 200),
  -- [{page, start, end}]
  pdf_spans jsonb not null default '[]' check (jsonb_typeof(pdf_spans) = 'array'),
  -- [{page, x0, y0, x1, y1}] in PDF user space
  boxes jsonb not null default '[]' check (jsonb_typeof(boxes) = 'array'),
  location_status text not null check (location_status in ('exact', 'aligned', 'approximate', 'unlocated')),
  location_confidence real not null check (location_confidence between 0 and 1),
  source text not null check (source in ('pdf', 'html', 'aligned')),
  attrs jsonb not null default '{}' check (jsonb_typeof(attrs) = 'object'),
  constraint document_elements_pkey primary key (build_id, id),
  constraint document_elements_id_ordinal check (id = 'el_' || lpad(ordinal::text, 6, '0'))
);
create unique index document_elements_order_idx on public.document_elements (build_id, ordinal);
create index document_elements_label_idx on public.document_elements (build_id, lower(label)) where label is not null;

create table public.element_relations (
  build_id uuid not null,
  from_id text not null,
  to_id text not null,
  kind text not null check (kind in ('child_of', 'refers_to', 'caption_of', 'defines_symbol', 'cites')),
  constraint element_relations_pkey primary key (build_id, from_id, kind, to_id),
  constraint element_relations_not_self check (from_id <> to_id),
  constraint element_relations_from_fkey foreign key (build_id, from_id)
    references public.document_elements(build_id, id) on delete cascade,
  constraint element_relations_to_fkey foreign key (build_id, to_id)
    references public.document_elements(build_id, id) on delete cascade
);
create index element_relations_to_idx on public.element_relations (build_id, to_id, kind);

-- §9.1: the deferred foreign key from T0042. MATCH SIMPLE, so it applies only once publish (T0048) sets the pointer.
alter table public.paper_versions add constraint paper_versions_active_build_fkey
  foreign key (active_build_id, id) references public.document_builds(id, paper_version_id);

alter table public.document_builds enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_elements enable row level security;
alter table public.element_relations enable row level security;
revoke all on public.document_builds from public, anon, authenticated;
revoke all on public.document_pages from public, anon, authenticated;
revoke all on public.document_elements from public, anon, authenticated;
revoke all on public.element_relations from public, anon, authenticated;
grant select, insert, update, delete on public.document_builds to service_role;
grant select, insert, update, delete on public.document_pages to service_role;
grant select, insert, update, delete on public.document_elements to service_role;
grant select, insert, update, delete on public.element_relations to service_role;

comment on table public.document_builds is 'T0046 shared, immutable document builds per paper version (no user data); server-role access only.';
comment on table public.document_pages is 'T0046 shared page text streams and line boxes of a build (no user data); server-role access only.';
comment on table public.document_elements is 'T0046 shared elements of a build with exact PDF spans (no user data); server-role access only.';
comment on table public.element_relations is 'T0046 shared relations between elements of one build (no user data); server-role access only.';

-- Stores a whole build in one transaction and returns it (created = true), or returns the stored build for the same
-- (version, builder version, PDF source) when one is ready or retired (created = false): builds are immutable. A
-- stored build that is still 'building' or 'failed' (a crashed or abandoned earlier run) is deleted with its rows
-- first (§5.4 idempotency). Concurrent callers converge on one build: a caller that loses the insert race returns
-- the winner's build. p_pages, p_elements and p_relations are the DocumentPage, DocumentElement and ElementRelation
-- arrays of src/lib/research/contracts.ts, which the caller has validated; the table checks enforce the rest.
create function public.insert_document_build(
  p_paper_version_id uuid, p_pdf_source_id uuid, p_builder_version text, p_extractor_version text,
  p_quality jsonb, p_pages jsonb, p_elements jsonb, p_relations jsonb default '[]'
) returns table (build_id uuid, status text, created boolean)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_existing_id uuid;
  v_existing_status text;
  v_id uuid;
begin
  if jsonb_typeof(p_quality) is distinct from 'object' then
    raise exception 'p_quality must be an object' using errcode = '22023';
  end if;
  if jsonb_typeof(p_pages) is distinct from 'array' or jsonb_array_length(p_pages) not between 1 and 300 then
    raise exception 'p_pages must be an array of 1 to 300 pages' using errcode = '22023';
  end if;
  if jsonb_typeof(p_elements) is distinct from 'array' or jsonb_array_length(p_elements) > 20000 then
    raise exception 'p_elements must be an array of at most 20000 elements' using errcode = '22023';
  end if;
  if jsonb_typeof(p_relations) is distinct from 'array' then
    raise exception 'p_relations must be an array' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.source_files sf
    where sf.id = p_pdf_source_id and sf.paper_version_id = p_paper_version_id and sf.kind = 'pdf'
  ) then
    raise exception 'the PDF source is not this version''s PDF' using errcode = '23503';
  end if;

  select b.id, b.status into v_existing_id, v_existing_status
  from public.document_builds b
  where b.paper_version_id = p_paper_version_id and b.builder_version = p_builder_version
    and b.pdf_source_id = p_pdf_source_id
  for update;
  if v_existing_id is not null and v_existing_status in ('ready', 'retired') then
    return query select v_existing_id, v_existing_status, false;
    return;
  end if;
  if v_existing_id is not null then
    delete from public.document_builds b where b.id = v_existing_id;
  end if;

  insert into public.document_builds (paper_version_id, pdf_source_id, builder_version, extractor_version, status, quality)
    values (p_paper_version_id, p_pdf_source_id, p_builder_version, p_extractor_version, 'ready', p_quality)
    on conflict on constraint document_builds_key do nothing
    returning document_builds.id into v_id;
  if v_id is null then
    -- A concurrent run inserted the build after our lookup; return its row.
    return query
      select b.id, b.status, false from public.document_builds b
      where b.paper_version_id = p_paper_version_id and b.builder_version = p_builder_version
        and b.pdf_source_id = p_pdf_source_id;
    return;
  end if;

  insert into public.document_pages (build_id, page_number, view_box, rotation, text, text_sha256, line_boxes)
    select v_id, (p.value->>'page')::integer,
      array(select v.value::double precision from jsonb_array_elements_text(p.value->'viewBox') with ordinality v(value, n) order by v.n),
      (p.value->>'rotation')::integer, p.value->>'text',
      encode(sha256(convert_to(p.value->>'text', 'UTF8')), 'hex'), p.value->'lineBoxes'
    from jsonb_array_elements(p_pages) p;

  insert into public.document_elements (build_id, id, ordinal, kind, section_path, text, latex, label, html_ref,
      pdf_spans, boxes, location_status, location_confidence, source, attrs)
    select v_id, e.value->>'id', (e.value->>'ordinal')::integer, e.value->>'kind',
      array(select s.value from jsonb_array_elements_text(coalesce(e.value->'sectionPath', '[]')) with ordinality s(value, n) order by s.n),
      e.value->>'text', e.value->>'latex', e.value->>'label', e.value->>'htmlRef',
      coalesce(e.value->'pdfSpans', '[]'), coalesce(e.value->'boxes', '[]'),
      e.value->'location'->>'status', (e.value->'location'->>'confidence')::real, e.value->>'source',
      coalesce(e.value->'attrs', '{}')
    from jsonb_array_elements(p_elements) e;

  insert into public.element_relations (build_id, from_id, to_id, kind)
    select v_id, r.value->>'from', r.value->>'to', r.value->>'kind'
    from jsonb_array_elements(p_relations) r;

  return query select v_id, 'ready'::text, true;
end;
$$;

revoke all on function public.insert_document_build(uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.insert_document_build(uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb) to service_role;
