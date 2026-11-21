-- T0047 (Milestone 16, plan §5.4 chunk, §6.2, §6.4, §9.1): chunk sets of a document build. One immutable set per
-- (build, chunker version), its child and parent chunks with two generated full-text vectors, and the provenance of
-- every chunk (which slice of which element each part of its text is). Embeddings are not here (T0048): a later
-- embedding space reuses the same chunk set.
--
-- These tables are shared and public-derived like the document tables (T0046): they hold no user identifiers. Browser
-- roles have no direct access; server code uses the service role. A set is written in one transaction by
-- insert_chunk_set(), and it can become 'ready' only when its provenance is complete (chunk_set_provenance_problems()
-- finds nothing, enforced by a trigger for any writer). Once a set is ready or retired, its chunks and provenance can
-- no longer be inserted, changed or deleted on their own.
--
-- Offsets: chunk_elements char_start/char_end (within chunks.text) and element_start/element_end (within
-- document_elements.text) are UTF-16 code-unit offsets (JavaScript string indices), like every offset in the build.
-- They differ from PostgreSQL character positions after an astral character; public.utf16_slice() converts.

-- UTF-16 length of a text: one unit per character, two for a character outside the Basic Multilingual Plane.
create function public.utf16_length(p_text text) returns integer
language sql immutable strict parallel safe set search_path = '' as $$
  select char_length(p_text) + regexp_count(p_text, '[\U00010000-\U0010FFFF]')
$$;

-- p_text[p_start, p_end) in UTF-16 offsets (JavaScript's text.slice(start, end) for in-range, ordered offsets).
create function public.utf16_slice(p_text text, p_start integer, p_end integer) returns text
language plpgsql immutable strict parallel safe set search_path = '' as $$
declare
  v_start integer := p_start;
  v_end integer := p_end;
  v_n integer := 1;
  v_position integer;
  v_unit integer;
begin
  if p_text !~ '[\U00010000-\U0010FFFF]' then
    return substr(p_text, p_start + 1, p_end - p_start);
  end if;
  loop
    -- The n-th astral character: its character position, then its UTF-16 offset (one extra unit per earlier one).
    v_position := regexp_instr(p_text, '[\U00010000-\U0010FFFF]', 1, v_n);
    exit when v_position = 0;
    v_unit := (v_position - 1) + (v_n - 1);
    if v_unit < p_start then v_start := v_start - 1; end if;
    if v_unit < p_end then v_end := v_end - 1; end if;
    v_n := v_n + 1;
  end loop;
  return substr(p_text, v_start + 1, v_end - v_start);
end;
$$;

create table public.chunk_sets (
  id uuid primary key default gen_random_uuid(),
  -- No cascade: a build with a chunk set cannot be deleted (index versions will depend on the set).
  build_id uuid not null references public.document_builds(id),
  -- 'chunk-v1'
  chunker_version text not null check (chunker_version ~ '^[a-z][a-z0-9-]{0,31}$'),
  status text not null check (status in ('building', 'ready', 'failed', 'retired')),
  -- Child chunks; set by the trigger when the set becomes ready.
  chunk_count integer check (chunk_count >= 0),
  -- The chunker's counts (src/lib/retrieval/chunker.ts ChunkSet.stats).
  stats jsonb not null default '{}' check (jsonb_typeof(stats) = 'object' and octet_length(stats::text) <= 10000),
  created_at timestamptz not null default now(),
  constraint chunk_sets_key unique (build_id, chunker_version)
);

create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  chunk_set_id uuid not null references public.chunk_sets(id) on delete cascade,
  -- Reading order within the level, from 0.
  ordinal integer not null check (ordinal >= 0),
  level text not null check (level in ('child', 'parent')),
  -- Children point at their section parent (§6.2); parents and reference children have none.
  parent_chunk_id uuid references public.chunks(id) on delete cascade,
  kind text not null check (kind in ('text', 'equation', 'table', 'figure_caption', 'reference')),
  -- Heading element IDs, outermost first, like document_elements.section_path.
  section_path text[] not null default '{}' check (cardinality(section_path) <= 20),
  -- '<title> › <section> › <subsection>', prepended for embedding and FTS only, never cited (§6.2).
  context_header text not null check (char_length(context_header) between 1 and 1000),
  -- Verbatim element text joined by two newlines (chunk_elements says which slice is which).
  text text not null check (char_length(text) between 1 and 12000),
  token_estimate integer not null check (token_estimate > 0),
  -- §6.4 keyword search: English (stemmed, with the header at a lower weight) for concepts, simple (unstemmed) for
  -- exact tokens. Line-end hyphenation inside a word ("atten-\ntion") is joined first; the stored text is unchanged.
  fts tsvector generated always as (
    setweight(to_tsvector('english'::regconfig, context_header), 'C')
    || setweight(to_tsvector('english'::regconfig, regexp_replace(text, '([A-Za-z])-\n([a-z])', '\1\2', 'g')), 'A')
  ) stored,
  fts_simple tsvector generated always as (
    to_tsvector('simple'::regconfig, regexp_replace(text, '([A-Za-z])-\n([a-z])', '\1\2', 'g'))
  ) stored,
  -- Also serves §6.4's (chunk_set_id, level) scope filter.
  constraint chunks_set_level_ordinal_key unique (chunk_set_id, level, ordinal),
  constraint chunks_parent_shape check (level = 'child' or (parent_chunk_id is null and kind = 'text'))
);
create index chunks_parent_idx on public.chunks (parent_chunk_id) where parent_chunk_id is not null;
create index chunks_fts_idx on public.chunks using gin (fts);
create index chunks_fts_simple_idx on public.chunks using gin (fts_simple);

create table public.chunk_elements (
  chunk_id uuid not null references public.chunks(id) on delete cascade,
  build_id uuid not null,
  element_id text not null,
  -- The piece's place in chunks.text.
  char_start integer not null check (char_start >= 0),
  char_end integer not null,
  -- The same text's place in document_elements.text (§6.5 deduplicates on element and this range).
  element_start integer not null check (element_start >= 0),
  element_end integer not null,
  constraint chunk_elements_pkey primary key (chunk_id, char_start),
  constraint chunk_elements_ranges check (char_end > char_start and element_end > element_start
    and char_end - char_start = element_end - element_start),
  constraint chunk_elements_element_fkey foreign key (build_id, element_id)
    references public.document_elements(build_id, id)
);
create index chunk_elements_element_idx on public.chunk_elements (build_id, element_id);

alter table public.chunk_sets enable row level security;
alter table public.chunks enable row level security;
alter table public.chunk_elements enable row level security;
revoke all on public.chunk_sets from public, anon, authenticated;
revoke all on public.chunks from public, anon, authenticated;
revoke all on public.chunk_elements from public, anon, authenticated;
grant select, insert, update, delete on public.chunk_sets to service_role;
grant select, insert, update, delete on public.chunks to service_role;
grant select, insert, update, delete on public.chunk_elements to service_role;

comment on table public.chunk_sets is 'T0047 shared, immutable chunk sets per document build and chunker version (no user data); server-role access only.';
comment on table public.chunks is 'T0047 shared child and parent chunks with full-text vectors (no user data); server-role access only.';
comment on table public.chunk_elements is 'T0047 shared chunk provenance: element slices in UTF-16 offsets (no user data); server-role access only.';

-- Everything that keeps a chunk set from being complete, one row per problem; no rows means its provenance is
-- complete: the set has child chunks; every chunk has provenance rows from the set's build; each chunk's pieces
-- cover its text exactly, in order, two newlines apart, and each piece is the verbatim slice of its element at the
-- recorded range; a child's parent is a parent chunk of the same set.
create function public.chunk_set_provenance_problems(p_chunk_set_id uuid)
returns table (level text, ordinal integer, problem text)
language sql stable set search_path = '' as $$
  with pieces as (
    select c.level, c.ordinal, c.text as chunk_text, ce.char_start, ce.char_end, ce.element_start, ce.element_end,
      ce.build_id, e.text as element_text,
      lag(ce.char_end) over w as previous_end,
      row_number() over w as n, count(*) over (partition by c.id) as piece_count
    from public.chunks c
    join public.chunk_elements ce on ce.chunk_id = c.id
    join public.document_elements e on e.build_id = ce.build_id and e.id = ce.element_id
    where c.chunk_set_id = p_chunk_set_id
    window w as (partition by c.id order by ce.char_start)
  )
  select 'set', null::integer, 'the set has no child chunks'
    where not exists (select 1 from public.chunks c where c.chunk_set_id = p_chunk_set_id and c.level = 'child')
  union all
  select c.level, c.ordinal, 'no provenance'
    from public.chunks c
    where c.chunk_set_id = p_chunk_set_id and not exists (select 1 from public.chunk_elements ce where ce.chunk_id = c.id)
  union all
  select c.level, c.ordinal, 'a piece is from another build'
    from public.chunks c
    join public.chunk_sets s on s.id = c.chunk_set_id
    join public.chunk_elements ce on ce.chunk_id = c.id
    where c.chunk_set_id = p_chunk_set_id and ce.build_id <> s.build_id
  union all
  select p.level, p.ordinal, 'piece ' || p.n || ' is outside its element'
    from pieces p where p.element_end > public.utf16_length(p.element_text)
  union all
  select p.level, p.ordinal, 'piece ' || p.n || ' does not continue the text'
    from pieces p where p.char_start <> coalesce(p.previous_end + 2, 0)
  union all
  select p.level, p.ordinal, 'the pieces do not end the text'
    from pieces p where p.n = p.piece_count and p.char_end <> public.utf16_length(p.chunk_text)
  union all
  select p.level, p.ordinal, 'piece ' || p.n || ' differs from its element'
    from pieces p
    where p.element_end <= public.utf16_length(p.element_text) and p.char_end <= public.utf16_length(p.chunk_text)
      and public.utf16_slice(p.chunk_text, p.char_start, p.char_end) is distinct from public.utf16_slice(p.element_text, p.element_start, p.element_end)
  union all
  select p.level, p.ordinal, 'the text before piece ' || p.n || ' is not the separator'
    from pieces p
    where p.previous_end is not null and p.char_start = p.previous_end + 2
      and public.utf16_slice(p.chunk_text, p.previous_end, p.char_start) is distinct from E'\n\n'
  union all
  select c.level, c.ordinal, 'the parent is not a parent chunk of this set'
    from public.chunks c
    join public.chunks parent on parent.id = c.parent_chunk_id
    where c.chunk_set_id = p_chunk_set_id and (parent.chunk_set_id <> c.chunk_set_id or parent.level <> 'parent')
$$;

-- Status transitions and immutability of a chunk set: it is inserted 'building'; it becomes 'ready' only with
-- complete provenance (chunk_count is then set to its child chunks); 'ready' may become 'retired'; nothing else
-- changes once it has left 'building'.
create function public.chunk_sets_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  v_problem text;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'building' then
      raise exception 'a chunk set is inserted as building' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.build_id <> old.build_id or new.chunker_version <> old.chunker_version or new.created_at <> old.created_at then
    raise exception 'a chunk set''s build and version are immutable' using errcode = '23514';
  end if;
  if old.status <> 'building' and (new.stats is distinct from old.stats or new.chunk_count is distinct from old.chunk_count) then
    raise exception 'a % chunk set is immutable', old.status using errcode = '23514';
  end if;
  if not ((old.status = 'building' and new.status in ('building', 'ready', 'failed'))
      or (old.status = 'ready' and new.status in ('ready', 'retired'))
      or (old.status = new.status)) then
    raise exception 'a chunk set cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  if old.status = 'building' and new.status = 'ready' then
    select p.level || coalesce(' ' || p.ordinal, '') || ': ' || p.problem into v_problem
      from public.chunk_set_provenance_problems(new.id) p limit 1;
    if v_problem is not null then
      raise exception 'chunk set provenance is incomplete: %', v_problem using errcode = '23514';
    end if;
    new.chunk_count := (select count(*) from public.chunks c where c.chunk_set_id = new.id and c.level = 'child');
  end if;
  return new;
end;
$$;

-- Chunks and provenance rows can be written only while their set is 'building' (an update needs that of the old and
-- the new row's set). They can be deleted while it is building or failed, and with their set (a cascade from a deleted
-- set finds no set row), never from a ready or retired set on their own.
create function public.chunk_rows_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  v_old text;
  v_new text;
begin
  if tg_table_name = 'chunks' then
    if tg_op <> 'INSERT' then select s.status into v_old from public.chunk_sets s where s.id = old.chunk_set_id; end if;
    if tg_op <> 'DELETE' then select s.status into v_new from public.chunk_sets s where s.id = new.chunk_set_id; end if;
  else
    if tg_op <> 'INSERT' then
      select s.status into v_old from public.chunks c join public.chunk_sets s on s.id = c.chunk_set_id where c.id = old.chunk_id;
    end if;
    if tg_op <> 'DELETE' then
      select s.status into v_new from public.chunks c join public.chunk_sets s on s.id = c.chunk_set_id where c.id = new.chunk_id;
    end if;
  end if;
  if tg_op = 'DELETE' then
    if v_old in ('ready', 'retired') then
      raise exception 'rows of a % chunk set are immutable', v_old using errcode = '23514';
    end if;
    return old;
  end if;
  if v_new is distinct from 'building' or (tg_op = 'UPDATE' and v_old is distinct from 'building') then
    raise exception 'chunk rows can be written only in a building chunk set' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger chunk_sets_guard before insert or update on public.chunk_sets
  for each row execute function public.chunk_sets_guard();
create trigger chunks_guard before insert or update or delete on public.chunks
  for each row execute function public.chunk_rows_guard();
create trigger chunk_elements_guard before insert or update or delete on public.chunk_elements
  for each row execute function public.chunk_rows_guard();

-- Stores a whole chunk set in one transaction and returns it (created = true), or returns the stored set for the same
-- (build, chunker version) when it is ready or retired (created = false): chunk sets are immutable. A stored set that
-- is still 'building' or 'failed' is deleted with its rows first (§5.4 idempotency). Concurrent callers converge on one
-- set: a caller that loses the insert race returns the winner's set. The build must be ready.
--
-- p_chunks is an array of chunks as src/lib/retrieval/chunk-store.ts sends them (validated by the chunker):
-- {level, ordinal, parentOrdinal, kind, sectionPath, contextHeader, text, tokenEstimate,
--  pieces: [{elementId, elementStart, elementEnd, chunkStart, chunkEnd}]}.
-- The set is inserted 'building' and then marked 'ready', which the trigger allows only with complete provenance; any
-- problem aborts the whole call, so no partial set is ever stored.
create function public.insert_chunk_set(p_build_id uuid, p_chunker_version text, p_stats jsonb, p_chunks jsonb)
returns table (chunk_set_id uuid, status text, created boolean, chunk_count integer)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_existing_id uuid;
  v_existing_status text;
  v_id uuid;
  v_count integer;
begin
  if jsonb_typeof(p_stats) is distinct from 'object' then
    raise exception 'p_stats must be an object' using errcode = '22023';
  end if;
  if jsonb_typeof(p_chunks) is distinct from 'array' or jsonb_array_length(p_chunks) not between 1 and 50000 then
    raise exception 'p_chunks must be an array of 1 to 50000 chunks' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_builds b where b.id = p_build_id and b.status = 'ready') then
    raise exception 'the build is not a ready document build' using errcode = '23503';
  end if;

  select s.id, s.status into v_existing_id, v_existing_status
  from public.chunk_sets s
  where s.build_id = p_build_id and s.chunker_version = p_chunker_version
  for update;
  if v_existing_id is not null and v_existing_status in ('ready', 'retired') then
    return query select s.id, s.status, false, s.chunk_count from public.chunk_sets s where s.id = v_existing_id;
    return;
  end if;
  if v_existing_id is not null then
    delete from public.chunk_sets s where s.id = v_existing_id;
  end if;

  insert into public.chunk_sets (build_id, chunker_version, status, stats)
    values (p_build_id, p_chunker_version, 'building', p_stats)
    on conflict on constraint chunk_sets_key do nothing
    returning chunk_sets.id into v_id;
  if v_id is null then
    -- A concurrent run inserted the set after our lookup; return its row.
    return query
      select s.id, s.status, false, s.chunk_count from public.chunk_sets s
      where s.build_id = p_build_id and s.chunker_version = p_chunker_version;
    return;
  end if;

  insert into public.chunks (chunk_set_id, ordinal, level, kind, section_path, context_header, text, token_estimate)
    select v_id, (c.value->>'ordinal')::integer, 'parent', c.value->>'kind',
      array(select s.value from jsonb_array_elements_text(coalesce(c.value->'sectionPath', '[]')) with ordinality s(value, n) order by s.n),
      c.value->>'contextHeader', c.value->>'text', (c.value->>'tokenEstimate')::integer
    from jsonb_array_elements(p_chunks) c
    where c.value->>'level' = 'parent';

  if exists (
    select 1 from jsonb_array_elements(p_chunks) c
    where c.value->>'level' is distinct from 'parent' and jsonb_typeof(c.value->'parentOrdinal') = 'number'
      and not exists (
        select 1 from public.chunks p
        where p.chunk_set_id = v_id and p.level = 'parent' and p.ordinal = (c.value->>'parentOrdinal')::integer
      )
  ) then
    raise exception 'a child names a parent that is not in the set' using errcode = '23503';
  end if;

  insert into public.chunks (chunk_set_id, ordinal, level, parent_chunk_id, kind, section_path, context_header, text, token_estimate)
    select v_id, (c.value->>'ordinal')::integer, c.value->>'level', p.id, c.value->>'kind',
      array(select s.value from jsonb_array_elements_text(coalesce(c.value->'sectionPath', '[]')) with ordinality s(value, n) order by s.n),
      c.value->>'contextHeader', c.value->>'text', (c.value->>'tokenEstimate')::integer
    from jsonb_array_elements(p_chunks) c
    left join public.chunks p
      on p.chunk_set_id = v_id and p.level = 'parent' and p.ordinal = (c.value->>'parentOrdinal')::integer
    where c.value->>'level' is distinct from 'parent';

  insert into public.chunk_elements (chunk_id, build_id, element_id, char_start, char_end, element_start, element_end)
    select ch.id, p_build_id, e.value->>'elementId', (e.value->>'chunkStart')::integer, (e.value->>'chunkEnd')::integer,
      (e.value->>'elementStart')::integer, (e.value->>'elementEnd')::integer
    from jsonb_array_elements(p_chunks) c
    join public.chunks ch
      on ch.chunk_set_id = v_id and ch.level = c.value->>'level' and ch.ordinal = (c.value->>'ordinal')::integer
    cross join lateral jsonb_array_elements(coalesce(c.value->'pieces', '[]')) e;

  -- The trigger refuses this unless the provenance is complete, and sets chunk_count.
  update public.chunk_sets s set status = 'ready' where s.id = v_id returning s.chunk_count into v_count;
  return query select v_id, 'ready'::text, true, v_count;
end;
$$;

revoke all on function public.utf16_length(text) from public, anon, authenticated;
revoke all on function public.utf16_slice(text, integer, integer) from public, anon, authenticated;
revoke all on function public.chunk_set_provenance_problems(uuid) from public, anon, authenticated;
revoke all on function public.chunk_sets_guard() from public, anon, authenticated;
revoke all on function public.chunk_rows_guard() from public, anon, authenticated;
revoke all on function public.insert_chunk_set(uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.utf16_length(text) to service_role;
grant execute on function public.utf16_slice(text, integer, integer) to service_role;
grant execute on function public.chunk_set_provenance_problems(uuid) to service_role;
grant execute on function public.insert_chunk_set(uuid, text, jsonb, jsonb) to service_role;
