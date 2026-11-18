-- T0048 (Milestone 16, plan §5.4 embed/validate/publish, §6.3, §6.4, §9.1, §10.2): embedding spaces, index versions
-- (one chunk set embedded in one space), chunk embeddings, and the atomic publish that makes a paper version askable.
-- Also: the embedding usage budget (its own windows and limits, separate from generation calls), and a non-counting
-- `defer` outcome for ingestion steps that wait on a quota (F039).
--
-- These tables are shared and public-derived like the chunk tables (T0047): they hold no user identifiers. Browser
-- roles have no direct access; server code uses the service role.
--
-- Completeness is enforced in SQL for every writer: an index version can become 'validating' or 'ready' only when
-- index_version_problems() finds nothing (every embeddable child chunk has an embedding of the space's dimensions, the
-- chunk set is ready with complete provenance, and every chunkable element of the build is in a child chunk).
-- Embeddings can be written only while their index version is 'building', and only for embeddable chunks (children
-- that are not references; T0048 decision 1: reference chunks are found through full-text search only).
--
-- Search is exact and scoped (§6.4), so there is no ANN index.
--
-- The functions assume READ COMMITTED (the Supabase Data API default), as the earlier research functions do.

create extension if not exists vector with schema extensions;

create table public.embedding_spaces (
  -- 'gemini-embedding-2@768', the space component of the ingestion pipeline key (resolve.ts EMBEDDING_SPACE).
  id text primary key check (char_length(id) <= 100 and id ~ '^[a-z0-9][a-z0-9.-]*@[1-9][0-9]*(/[a-z0-9-]+)?$'),
  provider text not null check (provider in ('gemini')),
  model text not null check (model ~ '^[A-Za-z0-9._-]{1,100}$'),
  -- chunk_embeddings.embedding is vector(768); a space of another size needs its own column or table (§9.1 note).
  dimensions integer not null check (dimensions = 768),
  -- The prefix templates (§6.3): {title}, {text} and {query} are filled in by src/lib/retrieval/embeddings.ts.
  doc_task text not null check (char_length(doc_task) between 1 and 500),
  query_task text not null check (char_length(query_task) between 1 and 500),
  normalized boolean not null,
  status text not null check (status in ('active', 'deprecated')),
  created_at timestamptz not null default now()
);

insert into public.embedding_spaces (id, provider, model, dimensions, doc_task, query_task, normalized, status)
values ('gemini-embedding-2@768', 'gemini', 'gemini-embedding-2', 768,
  E'title: {title} | text: {text}', 'task: search result | query: {query}', true, 'active')
on conflict (id) do nothing;

-- Lets an index version prove that its build is its chunk set's build.
alter table public.chunk_sets add constraint chunk_sets_id_build_key unique (id, build_id);

create table public.index_versions (
  id uuid primary key default gen_random_uuid(),
  chunk_set_id uuid not null,
  embedding_space_id text not null references public.embedding_spaces(id),
  -- The chunk set's build and that build's version, copied so the paper_versions pointers can be checked by keys.
  build_id uuid not null,
  paper_version_id uuid not null,
  status text not null check (status in ('building', 'validating', 'ready', 'failed', 'retired')),
  -- Embeddable children; set by the trigger when the version becomes ready.
  embedded_count integer check (embedded_count >= 0),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  retired_at timestamptz,
  constraint index_versions_key unique (chunk_set_id, embedding_space_id),
  constraint index_versions_pointer_key unique (id, build_id, paper_version_id),
  -- No cascade: a chunk set or build with an index version cannot be deleted.
  constraint index_versions_chunk_set_fkey foreign key (chunk_set_id, build_id) references public.chunk_sets(id, build_id),
  constraint index_versions_build_fkey foreign key (build_id, paper_version_id) references public.document_builds(id, paper_version_id),
  constraint index_versions_published check ((status in ('ready', 'retired')) = (published_at is not null)),
  constraint index_versions_retired check ((status = 'retired') = (retired_at is not null))
);

create table public.chunk_embeddings (
  chunk_id uuid not null references public.chunks(id) on delete cascade,
  embedding_space_id text not null references public.embedding_spaces(id),
  -- Unit length (normalized by the application, §6.3); compared with cosine distance (<=>) in T0049.
  embedding extensions.vector(768) not null,
  created_at timestamptz not null default now(),
  constraint chunk_embeddings_pkey primary key (chunk_id, embedding_space_id)
);

-- §9.1: the deferred foreign key from T0042. MATCH SIMPLE, so it applies once publish sets the pointer; with the pair
-- check, an active index version always belongs to the version and to its active build.
alter table public.paper_versions
  add constraint paper_versions_active_index_fkey foreign key (active_index_version_id, active_build_id, id)
    references public.index_versions(id, build_id, paper_version_id),
  add constraint paper_versions_active_pair check (active_index_version_id is null or active_build_id is not null);

alter table public.embedding_spaces enable row level security;
alter table public.index_versions enable row level security;
alter table public.chunk_embeddings enable row level security;
revoke all on public.embedding_spaces from public, anon, authenticated;
revoke all on public.index_versions from public, anon, authenticated;
revoke all on public.chunk_embeddings from public, anon, authenticated;
grant select, insert, update, delete on public.embedding_spaces to service_role;
grant select, insert, update, delete on public.index_versions to service_role;
grant select, insert, update, delete on public.chunk_embeddings to service_role;

comment on table public.embedding_spaces is 'T0048 shared embedding spaces (model, dimensions, prefixes); server-role access only.';
comment on table public.index_versions is 'T0048 shared index versions: one chunk set embedded in one space (no user data); server-role access only.';
comment on table public.chunk_embeddings is 'T0048 shared chunk embeddings per space (no user data); server-role access only.';

-- Everything that keeps an index version from being complete, one row per problem; no rows means it may be published:
-- the version exists; its chunk set is ready, with complete provenance and a correct chunk_count; its space is active;
-- every chunkable element of the build with letters or digits (the chunker covers every element that is not a title,
-- heading or 'other' and has non-whitespace text) is in a child chunk, which also means every page with such text is
-- covered; the set has embeddable children (children that are not references); each has an embedding in the space,
-- with the space's dimensions.
create function public.index_version_problems(p_index_version_id uuid)
returns table (problem text)
language sql stable set search_path = '' as $$
  with iv as (
    select v.id, v.chunk_set_id, v.build_id, v.embedding_space_id, s.status as set_status, s.chunk_count,
      sp.dimensions, sp.status as space_status
    from public.index_versions v
    join public.chunk_sets s on s.id = v.chunk_set_id
    join public.embedding_spaces sp on sp.id = v.embedding_space_id
    where v.id = p_index_version_id
  ),
  embeddable as (
    select c.id, c.ordinal from public.chunks c join iv on iv.chunk_set_id = c.chunk_set_id
    where c.level = 'child' and c.kind <> 'reference'
  )
  select 'no such index version' where not exists (select 1 from iv)
  union all
  select 'the chunk set is ' || iv.set_status from iv where iv.set_status <> 'ready'
  union all
  select 'the embedding space is ' || iv.space_status from iv where iv.space_status <> 'active'
  union all
  select 'chunk set provenance: ' || p.level || coalesce(' ' || p.ordinal, '') || ': ' || p.problem
    from iv cross join lateral public.chunk_set_provenance_problems(iv.chunk_set_id) p
  union all
  select 'chunk_count is ' || coalesce(iv.chunk_count::text, 'null') || ', but the set has ' || n.children || ' child chunks'
    from iv cross join lateral (
      select count(*)::integer as children from public.chunks c where c.chunk_set_id = iv.chunk_set_id and c.level = 'child'
    ) n
    where iv.chunk_count is distinct from n.children
  union all
  select 'element ' || e.id || ' (' || e.kind || ') is in no child chunk'
    from iv join public.document_elements e on e.build_id = iv.build_id
    where e.kind not in ('title', 'heading', 'other') and e.text ~ '[A-Za-z0-9]'
      and not exists (
        select 1 from public.chunk_elements ce join public.chunks c on c.id = ce.chunk_id
        where ce.build_id = e.build_id and ce.element_id = e.id and c.chunk_set_id = iv.chunk_set_id and c.level = 'child'
      )
  union all
  select 'the set has no embeddable child chunks' from iv where not exists (select 1 from embeddable)
  union all
  select 'child ' || x.ordinal || ' has no embedding'
    from embeddable x cross join iv
    where not exists (
      select 1 from public.chunk_embeddings ce where ce.chunk_id = x.id and ce.embedding_space_id = iv.embedding_space_id
    )
  union all
  select 'child ' || x.ordinal || ' has ' || extensions.vector_dims(ce.embedding) || ' dimensions, not ' || iv.dimensions
    from embeddable x cross join iv
    join public.chunk_embeddings ce on ce.chunk_id = x.id and ce.embedding_space_id = iv.embedding_space_id
    where extensions.vector_dims(ce.embedding) <> iv.dimensions
$$;

-- Status transitions of an index version: inserted 'building' over a ready chunk set; building → validating or
-- failed; failed → building (a later job resumes it); validating → ready or failed; ready → retired. Entering
-- 'validating' or 'ready' requires index_version_problems() to find nothing; 'ready' sets embedded_count and
-- published_at, 'retired' sets retired_at. Its chunk set, space, build, version and created time never change.
create function public.index_versions_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  v_problem text;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'building' or new.embedded_count is not null or new.published_at is not null or new.retired_at is not null then
      raise exception 'an index version is inserted as building' using errcode = '23514';
    end if;
    if not exists (select 1 from public.chunk_sets s where s.id = new.chunk_set_id and s.status = 'ready') then
      raise exception 'an index version needs a ready chunk set' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.chunk_set_id <> old.chunk_set_id or new.embedding_space_id <> old.embedding_space_id or new.build_id <> old.build_id
      or new.paper_version_id <> old.paper_version_id or new.created_at <> old.created_at then
    raise exception 'an index version''s chunk set, space and version are immutable' using errcode = '23514';
  end if;
  if old.status in ('ready', 'retired') and (new.embedded_count is distinct from old.embedded_count or new.published_at is distinct from old.published_at) then
    raise exception 'a published index version is immutable' using errcode = '23514';
  end if;
  if not ((old.status = new.status)
      or (old.status = 'building' and new.status in ('validating', 'failed'))
      or (old.status = 'failed' and new.status = 'building')
      or (old.status = 'validating' and new.status in ('ready', 'failed'))
      or (old.status = 'ready' and new.status = 'retired')) then
    raise exception 'an index version cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  if new.status in ('validating', 'ready') and old.status <> new.status then
    select p.problem into v_problem from public.index_version_problems(new.id) p limit 1;
    if v_problem is not null then
      raise exception 'the index version is incomplete: %', v_problem using errcode = '23514';
    end if;
  end if;
  if new.status = 'ready' and old.status <> 'ready' then
    new.embedded_count := (
      select count(*) from public.chunks c join public.chunk_embeddings ce on ce.chunk_id = c.id and ce.embedding_space_id = new.embedding_space_id
      where c.chunk_set_id = new.chunk_set_id and c.level = 'child' and c.kind <> 'reference'
    );
    new.published_at := now();
  end if;
  if new.status = 'retired' and old.status <> 'retired' then
    new.retired_at := now();
  end if;
  return new;
end;
$$;

-- Embeddings are immutable. One can be inserted only for an embeddable chunk (a child that is not a reference) whose
-- chunk set has a 'building' index version in that space, and deleted only while that version is building or failed
-- (or with its chunk, which T0047 allows only for a building or failed chunk set, which has no index version).
create function public.chunk_embeddings_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  v_status text;
begin
  if tg_op = 'UPDATE' then
    raise exception 'chunk embeddings are immutable' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.chunks c where c.id = new.chunk_id and c.level = 'child' and c.kind <> 'reference') then
      raise exception 'only child chunks that are not references are embedded' using errcode = '23514';
    end if;
    select iv.status into v_status from public.chunks c
      join public.index_versions iv on iv.chunk_set_id = c.chunk_set_id and iv.embedding_space_id = new.embedding_space_id
      where c.id = new.chunk_id;
    if v_status is distinct from 'building' then
      raise exception 'embeddings can be written only for a building index version' using errcode = '23514';
    end if;
    return new;
  end if;
  select iv.status into v_status from public.chunks c
    join public.index_versions iv on iv.chunk_set_id = c.chunk_set_id and iv.embedding_space_id = old.embedding_space_id
    where c.id = old.chunk_id;
  if v_status in ('validating', 'ready', 'retired') then
    raise exception 'embeddings of a % index version cannot be deleted', v_status using errcode = '23514';
  end if;
  return old;
end;
$$;

create trigger index_versions_guard before insert or update on public.index_versions
  for each row execute function public.index_versions_guard();
create trigger chunk_embeddings_guard before insert or update or delete on public.chunk_embeddings
  for each row execute function public.chunk_embeddings_guard();

-- Returns the index version of the chunk set in the space, creating it ('building') on first use; a 'failed' one is
-- reopened ('building'), keeping its stored embeddings. Concurrent callers converge on one row (created = true for
-- exactly one). The counts are the set's embeddable children and those already embedded in the space.
create function public.ensure_index_version(p_chunk_set_id uuid, p_embedding_space_id text)
returns table (index_version_id uuid, status text, created boolean, embeddable_count integer, embedded_count integer)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_build_id uuid;
  v_version_id uuid;
  v_id uuid;
  v_created boolean := false;
begin
  select s.build_id, b.paper_version_id into v_build_id, v_version_id
  from public.chunk_sets s join public.document_builds b on b.id = s.build_id
  where s.id = p_chunk_set_id and s.status = 'ready';
  if v_build_id is null then
    raise exception 'the chunk set is not a ready chunk set' using errcode = '23503';
  end if;
  if not exists (select 1 from public.embedding_spaces sp where sp.id = p_embedding_space_id and sp.status = 'active') then
    raise exception 'the embedding space is not an active space' using errcode = '23503';
  end if;
  insert into public.index_versions (chunk_set_id, embedding_space_id, build_id, paper_version_id, status)
    values (p_chunk_set_id, p_embedding_space_id, v_build_id, v_version_id, 'building')
    on conflict on constraint index_versions_key do nothing
    returning index_versions.id into v_id;
  if v_id is not null then
    v_created := true;
  else
    select iv.id into strict v_id from public.index_versions iv
      where iv.chunk_set_id = p_chunk_set_id and iv.embedding_space_id = p_embedding_space_id;
    update public.index_versions iv set status = 'building' where iv.id = v_id and iv.status = 'failed';
  end if;
  return query
    select iv.id, iv.status, v_created,
      (select count(*)::integer from public.chunks c where c.chunk_set_id = p_chunk_set_id and c.level = 'child' and c.kind <> 'reference'),
      (select count(*)::integer from public.chunks c
        join public.chunk_embeddings ce on ce.chunk_id = c.id and ce.embedding_space_id = p_embedding_space_id
        where c.chunk_set_id = p_chunk_set_id and c.level = 'child' and c.kind <> 'reference')
    from public.index_versions iv where iv.id = v_id;
end;
$$;

-- The next embeddable children of the version's chunk set that have no embedding in its space, in reading order.
create function public.list_missing_chunk_embeddings(p_index_version_id uuid, p_limit integer)
returns table (chunk_id uuid, ordinal integer, context_header text, text text)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.ordinal, c.context_header, c.text
  from public.index_versions iv
  join public.chunks c on c.chunk_set_id = iv.chunk_set_id
  where iv.id = p_index_version_id and c.level = 'child' and c.kind <> 'reference'
    and not exists (
      select 1 from public.chunk_embeddings ce where ce.chunk_id = c.id and ce.embedding_space_id = iv.embedding_space_id
    )
  order by c.ordinal
  limit least(greatest(p_limit, 1), 100);
$$;

-- Stores one batch of embeddings for chunks of the version's chunk set, in one statement. p_embeddings is
-- [{chunkId, embedding: [d numbers]}] (1 to 100 items, d = the space's dimensions), as src/lib/retrieval/index-store.ts
-- sends it after validation. A chunk that already has an embedding in the space keeps it (a duplicate run is harmless).
-- Returns how many rows were inserted and how many embeddable children are still missing.
create function public.insert_chunk_embeddings(p_index_version_id uuid, p_embeddings jsonb)
returns table (inserted integer, missing integer)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_set_id uuid;
  v_space_id text;
  v_status text;
  v_dimensions integer;
  v_inserted integer;
begin
  if jsonb_typeof(p_embeddings) is distinct from 'array' or jsonb_array_length(p_embeddings) not between 1 and 100 then
    raise exception 'p_embeddings must be an array of 1 to 100 items' using errcode = '22023';
  end if;
  select iv.chunk_set_id, iv.embedding_space_id, iv.status, sp.dimensions into v_set_id, v_space_id, v_status, v_dimensions
  from public.index_versions iv join public.embedding_spaces sp on sp.id = iv.embedding_space_id
  where iv.id = p_index_version_id;
  if v_set_id is null then
    raise exception 'no such index version' using errcode = '23503';
  end if;
  if v_status <> 'building' then
    raise exception 'the index version is %, not building', v_status using errcode = '23514';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_embeddings) e
    where jsonb_typeof(e.value->'chunkId') is distinct from 'string'
      or jsonb_typeof(e.value->'embedding') is distinct from 'array'
      or jsonb_array_length(e.value->'embedding') <> v_dimensions
      or exists (select 1 from jsonb_array_elements(e.value->'embedding') x where jsonb_typeof(x.value) <> 'number')
  ) then
    raise exception 'each item needs a chunkId and an embedding of % numbers', v_dimensions using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_embeddings) e
    where not exists (select 1 from public.chunks c where c.id = (e.value->>'chunkId')::uuid and c.chunk_set_id = v_set_id)
  ) then
    raise exception 'a chunk is not in the index version''s chunk set' using errcode = '23503';
  end if;

  insert into public.chunk_embeddings (chunk_id, embedding_space_id, embedding)
    select (e.value->>'chunkId')::uuid, v_space_id,
      ('[' || array_to_string(array(
        select x.value from jsonb_array_elements_text(e.value->'embedding') with ordinality x(value, n) order by x.n
      ), ',') || ']')::extensions.vector
    from jsonb_array_elements(p_embeddings) e
    on conflict on constraint chunk_embeddings_pkey do nothing;
  get diagnostics v_inserted = row_count;

  return query
    select v_inserted, (
      select count(*)::integer from public.chunks c
      where c.chunk_set_id = v_set_id and c.level = 'child' and c.kind <> 'reference'
        and not exists (select 1 from public.chunk_embeddings ce where ce.chunk_id = c.id and ce.embedding_space_id = v_space_id)
    );
end;
$$;

-- The validate step (§5.4): a 'building' version with no problems becomes 'validating' (its embeddings are frozen);
-- one with problems becomes 'failed'. Any other status is returned unchanged. Returns the status, the number of
-- problems and the first 20, and page coverage for the log: pages of the build, and pages with text in a child chunk.
create function public.validate_index_version(p_index_version_id uuid)
returns table (status text, problem_count integer, problems text[], page_count integer, pages_covered integer)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_status text;
  v_build_id uuid;
  v_set_id uuid;
  v_problems text[];
begin
  select iv.status, iv.build_id, iv.chunk_set_id into v_status, v_build_id, v_set_id
  from public.index_versions iv where iv.id = p_index_version_id for update;
  if v_status is null then
    raise exception 'no such index version' using errcode = '23503';
  end if;
  v_problems := array(select p.problem from public.index_version_problems(p_index_version_id) p);
  if v_status = 'building' then
    v_status := case when cardinality(v_problems) = 0 then 'validating' else 'failed' end;
    update public.index_versions iv set status = v_status where iv.id = p_index_version_id;
  end if;
  return query select v_status, cardinality(v_problems), v_problems[1:20],
    (select count(*)::integer from public.document_pages pg where pg.build_id = v_build_id),
    (select count(distinct (span.value->>'page'))::integer
      from public.chunks c
      join public.chunk_elements ce on ce.chunk_id = c.id
      join public.document_elements e on e.build_id = ce.build_id and e.id = ce.element_id
      cross join lateral jsonb_array_elements(e.pdf_spans) span
      where c.chunk_set_id = v_set_id and c.level = 'child');
end;
$$;

-- The publish step (§5.4), in one transaction: the validated version becomes 'ready' (the trigger re-checks that it
-- is complete), the paper version points at it and its build and becomes 'ready', and the previously active index
-- version is retired, with its chunk set and build when the new version does not use them. Compare-and-set: nothing
-- changes unless the active pointer is still p_expected_active (null for a first publish). Publishers lock the paper
-- version first, so concurrent publishes of one paper version are serialized without deadlocks. Returns state:
--   published      — done; previous_index_version_id is the version it replaced (or null);
--   already_active — this version is already the active one (a duplicate run);
--   superseded     — this version was published and later replaced;
--   not_validated  — the version is building or failed (run validate first);
--   conflict       — the active pointer is not p_expected_active (re-read it and decide again).
create function public.publish_index_version(p_index_version_id uuid, p_expected_active uuid)
returns table (state text, paper_version_id uuid, active_index_version_id uuid, previous_index_version_id uuid)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_version_id uuid;
  v_active uuid;
  v_version_status text;
  v_status text;
  v_build_id uuid;
  v_set_id uuid;
  v_previous_build uuid;
  v_previous_set uuid;
begin
  select iv.paper_version_id into v_version_id from public.index_versions iv where iv.id = p_index_version_id;
  if v_version_id is null then
    raise exception 'no such index version' using errcode = '23503';
  end if;
  select pv.active_index_version_id, pv.status into v_active, v_version_status
  from public.paper_versions pv where pv.id = v_version_id for update;
  select iv.status, iv.build_id, iv.chunk_set_id into v_status, v_build_id, v_set_id
  from public.index_versions iv where iv.id = p_index_version_id for update;

  if v_active = p_index_version_id then
    return query select 'already_active'::text, v_version_id, v_active, null::uuid;
    return;
  end if;
  if v_status in ('ready', 'retired') then
    return query select 'superseded'::text, v_version_id, v_active, null::uuid;
    return;
  end if;
  if v_status <> 'validating' then
    return query select 'not_validated'::text, v_version_id, v_active, null::uuid;
    return;
  end if;
  if v_active is distinct from p_expected_active then
    return query select 'conflict'::text, v_version_id, v_active, null::uuid;
    return;
  end if;
  if v_version_status not in ('pending', 'ready') then
    raise exception 'a % paper version cannot be published', v_version_status using errcode = '23514';
  end if;

  update public.index_versions iv set status = 'ready' where iv.id = p_index_version_id;
  update public.paper_versions pv
    set active_index_version_id = p_index_version_id, active_build_id = v_build_id, status = 'ready'
    where pv.id = v_version_id;
  if v_active is not null then
    update public.index_versions iv set status = 'retired' where iv.id = v_active and iv.status = 'ready'
      returning iv.build_id, iv.chunk_set_id into v_previous_build, v_previous_set;
    if v_previous_set is distinct from v_set_id then
      update public.chunk_sets s set status = 'retired' where s.id = v_previous_set and s.status = 'ready';
    end if;
    if v_previous_build is distinct from v_build_id then
      update public.document_builds b set status = 'retired' where b.id = v_previous_build and b.status = 'ready';
    end if;
  end if;
  return query select 'published'::text, v_version_id, p_index_version_id, v_active;
end;
$$;

-- -----------------------------------------------------------------------------------------------------------------
-- Embedding usage (plan §11.1: reservations for generate and embed calls; T0048 decision 3)
-- -----------------------------------------------------------------------------------------------------------------

-- Embedding windows are project-wide (owner_id = the zero UUID, as for project_minute/project_day): embedding work is
-- shared per paper version, so no account is charged for it.
alter table public.ai_usage_windows drop constraint ai_usage_windows_window_kind_check;
alter table public.ai_usage_windows add constraint ai_usage_windows_window_kind_check check (window_kind in (
  'account_minute', 'account_day', 'project_minute', 'project_day', 'embed_minute', 'embed_day'
));

-- Reserves p_items embedding requests (each batch item counts as one request against Gemini's quota, T0039 §8) in the
-- project's embed_minute and embed_day windows, all or nothing. Returns 0 when reserved, otherwise the seconds until
-- the window that is full resets (the next minute, or the next Pacific midnight for the day window).
create function public.reserve_embedding_usage(p_items integer, p_minute_limit integer, p_day_limit integer)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  minute_start timestamptz := date_trunc('minute', now());
  day_start timestamptz := date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles';
  next_day timestamptz := (date_trunc('day', now() at time zone 'America/Los_Angeles') + interval '1 day') at time zone 'America/Los_Angeles';
  project_owner constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if p_items is null or p_minute_limit is null or p_day_limit is null
     or p_minute_limit not between 1 and 10000 or p_day_limit not between 1 and 1000000
     or p_items not between 1 and least(100, p_minute_limit) then
    raise exception 'Invalid embedding usage reservation' using errcode = '22023';
  end if;

  -- Serializes embedding reservations across function instances (a separate key from reserve_ai_usage).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_usage_embed:' || minute_start::text, 0));

  if coalesce((select request_count from public.ai_usage_windows
               where owner_id = project_owner and window_kind = 'embed_day' and window_start = day_start), 0)
     + p_items > p_day_limit then
    return greatest(1, ceil(extract(epoch from next_day - now()))::integer);
  end if;
  if coalesce((select request_count from public.ai_usage_windows
               where owner_id = project_owner and window_kind = 'embed_minute' and window_start = minute_start), 0)
     + p_items > p_minute_limit then
    return greatest(1, ceil(extract(epoch from minute_start + interval '1 minute' - now()))::integer);
  end if;

  insert into public.ai_usage_windows (owner_id, window_kind, window_start, request_count)
  values (project_owner, 'embed_minute', minute_start, p_items),
         (project_owner, 'embed_day', day_start, p_items)
  on conflict (owner_id, window_kind, window_start)
  do update set request_count = public.ai_usage_windows.request_count + excluded.request_count;
  return 0;
end;
$$;

-- -----------------------------------------------------------------------------------------------------------------
-- F039: a non-counting `defer` outcome for steps that wait on a quota
-- -----------------------------------------------------------------------------------------------------------------

-- Replaces the T0043 function (same signature and grants) and adds p_outcome = 'defer': the step is waiting for a
-- quota or a reset, not failing. The job is queued again until p_retry_at (required; capped at 1 day) and the claim's
-- attempt is given back, so waiting never makes a job dead. retry, failed and dead are unchanged.
create or replace function public.fail_ingestion_step(
  p_job_id uuid, p_token uuid, p_outcome text, p_error_code text, p_retry_at timestamptz default null
) returns setof public.ingestion_jobs
language plpgsql security invoker set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('retry', 'failed', 'dead', 'defer') then
    raise exception 'fail_ingestion_step: outcome must be retry, failed, dead or defer';
  end if;
  if p_outcome = 'defer' and p_retry_at is null then
    raise exception 'fail_ingestion_step: defer needs p_retry_at';
  end if;
  return query
    update public.ingestion_jobs j
      set status = case
          when p_outcome = 'defer' then 'queued'
          when p_outcome = 'retry' and j.attempts < j.max_attempts then 'queued'
          when p_outcome = 'failed' then 'failed'
          else 'dead'
        end,
        attempts = case when p_outcome = 'defer' then greatest(j.attempts - 1, 0) else j.attempts end,
        next_attempt_at = case
          when p_outcome = 'defer' then least(greatest(p_retry_at, now()), now() + interval '1 day')
          when p_outcome = 'retry' and j.attempts < j.max_attempts then greatest(
            now() + least(power(2, j.attempts) * interval '30 seconds', interval '1 hour'),
            -- least() ignores nulls, so a missing p_retry_at must not become the 1-day cap.
            case when p_retry_at is null then now() else least(p_retry_at, now() + interval '1 day') end
          )
          else j.next_attempt_at
        end,
        lease_token = null, lease_expires_at = null, last_error_code = p_error_code, updated_at = now()
      where j.id = p_job_id and j.status = 'running' and j.lease_token = p_token
      returning j.*;
end;
$$;

revoke all on function public.index_version_problems(uuid) from public, anon, authenticated;
revoke all on function public.index_versions_guard() from public, anon, authenticated;
revoke all on function public.chunk_embeddings_guard() from public, anon, authenticated;
revoke all on function public.ensure_index_version(uuid, text) from public, anon, authenticated;
revoke all on function public.list_missing_chunk_embeddings(uuid, integer) from public, anon, authenticated;
revoke all on function public.insert_chunk_embeddings(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.validate_index_version(uuid) from public, anon, authenticated;
revoke all on function public.publish_index_version(uuid, uuid) from public, anon, authenticated;
revoke all on function public.reserve_embedding_usage(integer, integer, integer) from public, anon, authenticated;
revoke all on function public.fail_ingestion_step(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.index_version_problems(uuid) to service_role;
grant execute on function public.ensure_index_version(uuid, text) to service_role;
grant execute on function public.list_missing_chunk_embeddings(uuid, integer) to service_role;
grant execute on function public.insert_chunk_embeddings(uuid, jsonb) to service_role;
grant execute on function public.validate_index_version(uuid) to service_role;
grant execute on function public.publish_index_version(uuid, uuid) to service_role;
grant execute on function public.reserve_embedding_usage(integer, integer, integer) to service_role;
grant execute on function public.fail_ingestion_step(uuid, uuid, text, text, timestamptz) to service_role;
