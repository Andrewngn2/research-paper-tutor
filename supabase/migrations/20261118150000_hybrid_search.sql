-- T0049 (Milestone 16, plan §6.4–6.6, §8.1, §8.6): the hybrid retrieval search functions. Exact scoped dense search
-- (pgvector cosine distance, no ANN index), English and simple full-text search, label lookup, and one provenance load.
-- Fusion, deduplication and the router's rank bonuses run in TypeScript (src/lib/retrieval/fuse.ts, search.ts).
--
-- Authorization (§8.6): these functions take only index version IDs, and the application obtains those only from
-- authorize_paper_scope() (T0042), which checks the caller's library. There is no user, build or chunk set argument and
-- no code path that searches an index the caller named directly. As defense in depth every function searches only
-- index versions that are 'ready' AND are their paper version's active index (paper_versions.active_index_version_id);
-- anything else in the list is silently left out, and src/lib/retrieval/search.ts refuses a scope that
-- describe_search_scope() does not return in full.
--
-- All functions are read-only (stable), security invoker with an empty search_path, and executable by service_role
-- only. With search_path = '' the pgvector operator is written schema-qualified: operator(extensions.<=>).
--
-- Reference chunks (kind 'reference') are never embedded (T0048 decision 1), so dense search cannot return them; the
-- full-text and label functions return them only when p_include_references is true, which the router sets only when
-- the question mentions a citation or a reference number (§6.2).

-- The searchable part of a scope, in the order given: each listed index version that is ready and active. Validates
-- the list (1 to 50 IDs, no nulls, no duplicates). Shared by every search function below.
create function public.search_scope(p_index_version_ids uuid[])
returns table (
  index_version_id uuid, scope_position integer, paper_version_id uuid, build_id uuid, chunk_set_id uuid,
  embedding_space_id text, child_count integer
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if p_index_version_ids is null or cardinality(p_index_version_ids) not between 1 and 50
     or array_position(p_index_version_ids, null) is not null
     or (select count(distinct id) from unnest(p_index_version_ids) as ids(id)) <> cardinality(p_index_version_ids) then
    raise exception 'p_index_version_ids must list 1 to 50 distinct index versions' using errcode = '22023';
  end if;
  return query
    select iv.id, s.n::integer, iv.paper_version_id, iv.build_id, iv.chunk_set_id, iv.embedding_space_id, cs.chunk_count
    from unnest(p_index_version_ids) with ordinality as s(id, n)
    join public.index_versions iv on iv.id = s.id and iv.status = 'ready'
    join public.paper_versions pv on pv.id = iv.paper_version_id and pv.active_index_version_id = iv.id
    join public.chunk_sets cs on cs.id = iv.chunk_set_id
    order by s.n;
end;
$$;

-- What search.ts checks before searching: the same rows as search_scope(). A requested version that is missing here
-- (not ready, or no longer its paper version's active index) makes the application refuse the whole scope.
create function public.describe_search_scope(p_index_version_ids uuid[])
returns table (
  index_version_id uuid, paper_version_id uuid, build_id uuid, chunk_set_id uuid, embedding_space_id text, child_count integer
)
language sql stable security invoker set search_path = '' as $$
  select s.index_version_id, s.paper_version_id, s.build_id, s.chunk_set_id, s.embedding_space_id, s.child_count
  from public.search_scope(p_index_version_ids) s
  order by s.scope_position;
$$;

-- §6.4 dense search, exact: the cosine distance from the query to every embedded child of the scope's index versions
-- in one embedding space (multi-space scopes are searched per space and fused by rank, never by distance, §6.3).
-- p_query_embedding is a JSON array of exactly the space's dimensions in numbers (the query text is embedded by the
-- application with the space's query prefix). Ordered by distance, then scope order and reading order.
create function public.search_chunks_dense(
  p_index_version_ids uuid[], p_embedding_space_id text, p_query_embedding jsonb, p_limit integer
)
returns table (chunk_id uuid, index_version_id uuid, distance double precision)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_dimensions integer;
  v_query extensions.vector;
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'p_limit must be between 1 and 200' using errcode = '22023';
  end if;
  select sp.dimensions into v_dimensions from public.embedding_spaces sp where sp.id = p_embedding_space_id;
  if v_dimensions is null then
    raise exception 'no such embedding space' using errcode = '22023';
  end if;
  if jsonb_typeof(p_query_embedding) is distinct from 'array' or jsonb_array_length(p_query_embedding) <> v_dimensions
     or exists (select 1 from jsonb_array_elements(p_query_embedding) x where jsonb_typeof(x) <> 'number') then
    raise exception 'p_query_embedding must be an array of % numbers', v_dimensions using errcode = '22023';
  end if;
  v_query := ('[' || (select string_agg(x::text, ',' order by n)
                      from jsonb_array_elements(p_query_embedding) with ordinality as t(x, n)) || ']')::extensions.vector;
  return query
    select c.id, s.index_version_id, (e.embedding operator(extensions.<=>) v_query)::double precision as distance
    from public.search_scope(p_index_version_ids) s
    join public.chunks c on c.chunk_set_id = s.chunk_set_id and c.level = 'child' and c.kind <> 'reference'
    join public.chunk_embeddings e on e.chunk_id = c.id and e.embedding_space_id = s.embedding_space_id
    where s.embedding_space_id = p_embedding_space_id
    order by 3, s.scope_position, c.ordinal
    limit p_limit;
end;
$$;

-- §6.4 keyword search over one of the two generated vectors: p_config 'english' searches chunks.fts (stemmed, with
-- the context header at weight C), 'simple' searches chunks.fts_simple (unstemmed text). The query is the OR of the
-- question's own lexemes in that configuration (T0049 decision 4: a question is not search syntax, and
-- websearch_to_tsquery's AND of every word rarely matches one chunk). Ranked by ts_rank_cd(vector, query, 32), then
-- scope order and reading order. matched_terms is how many distinct query lexemes the chunk contains and query_terms
-- how many the question has (the "weak retrieval" signal of §6.6). Returns nothing when the question has no lexemes (only stop words or punctuation).
create function public.search_chunks_fts(
  p_index_version_ids uuid[], p_query text, p_config text, p_include_references boolean, p_limit integer
)
returns table (chunk_id uuid, index_version_id uuid, score real, matched_terms integer, query_terms integer)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_config regconfig;
  v_lexemes text[];
  v_query tsquery;
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'p_limit must be between 1 and 200' using errcode = '22023';
  end if;
  if p_query is null or char_length(p_query) not between 1 and 4000 then
    raise exception 'p_query must have 1 to 4000 characters' using errcode = '22023';
  end if;
  if p_include_references is null then
    raise exception 'p_include_references is required' using errcode = '22023';
  end if;
  if p_config = 'english' then
    v_config := 'english'::regconfig;
  elsif p_config = 'simple' then
    v_config := 'simple'::regconfig;
  else
    raise exception 'p_config must be english or simple' using errcode = '22023';
  end if;

  v_lexemes := pg_catalog.tsvector_to_array(pg_catalog.to_tsvector(v_config, p_query));
  if cardinality(v_lexemes) = 0 then
    return;
  end if;
  -- Each lexeme is already normalized, so it is quoted as a tsquery literal (backslash and quote escaped), not
  -- parsed again.
  select string_agg('''' || replace(replace(l, '\', '\\'), '''', '''''') || '''', ' | ')::tsquery into v_query
  from unnest(v_lexemes) as l;

  return query
    with hits as (
      select c.id, s.index_version_id, s.scope_position, c.ordinal,
        case when p_config = 'english' then c.fts else c.fts_simple end as vector
      from public.search_scope(p_index_version_ids) s
      join public.chunks c on c.chunk_set_id = s.chunk_set_id and c.level = 'child'
      where (p_include_references or c.kind <> 'reference')
        and (case when p_config = 'english' then c.fts else c.fts_simple end) @@ v_query
    ), ranked as (
      select h.id, h.index_version_id, h.scope_position, h.ordinal, h.vector,
        pg_catalog.ts_rank_cd(h.vector, v_query, 32) as score
      from hits h
      order by score desc, h.scope_position, h.ordinal
      limit p_limit
    )
    select r.id, r.index_version_id, r.score,
      (select count(*)::integer from unnest(pg_catalog.tsvector_to_array(r.vector)) as v(l) where v.l = any (v_lexemes)),
      cardinality(v_lexemes)
    from ranked r
    order by r.score desc, r.scope_position, r.ordinal;
end;
$$;

-- §6.4 structural retrieval: the child chunks holding an element whose label matches one of p_labels, compared
-- case-insensitively ('(3)', 'Table 2', 'Figure 1', '[12]'; the router normalizes "Eq. 3" to '(3)'). Uses
-- document_elements_label_idx (build_id, lower(label)). Ordered by the label's position in p_labels, then scope order,
-- reading order and the element's place in the chunk.
create function public.search_elements_by_label(
  p_index_version_ids uuid[], p_labels text[], p_include_references boolean, p_limit integer
)
returns table (chunk_id uuid, index_version_id uuid, element_id text, label text)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_labels text[];
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'p_limit must be between 1 and 200' using errcode = '22023';
  end if;
  if p_labels is null or cardinality(p_labels) not between 1 and 20 or array_position(p_labels, null) is not null
     or exists (select 1 from unnest(p_labels) as l where char_length(l) not between 1 and 200) then
    raise exception 'p_labels must list 1 to 20 labels of 1 to 200 characters' using errcode = '22023';
  end if;
  if p_include_references is null then
    raise exception 'p_include_references is required' using errcode = '22023';
  end if;
  v_labels := array(select lower(l) from unnest(p_labels) as l);
  return query
    select c.id, s.index_version_id, e.id, e.label
    from public.search_scope(p_index_version_ids) s
    join public.document_elements e on e.build_id = s.build_id and lower(e.label) = any (v_labels)
    join public.chunk_elements ce on ce.build_id = e.build_id and ce.element_id = e.id
    join public.chunks c on c.id = ce.chunk_id and c.chunk_set_id = s.chunk_set_id and c.level = 'child'
    where p_include_references or c.kind <> 'reference'
    order by array_position(v_labels, lower(e.label)), s.scope_position, c.ordinal, ce.char_start
    limit p_limit;
end;
$$;

-- §6.4 provenance: the requested child chunks that are in the scope, plus their section parents (§6.2 expansion), in
-- one query. Per chunk: its text, kind and reading order, its section titles (the heading elements of section_path,
-- outermost first) and its pieces with each element's ordinal, kind, label, LaTeX and PDF spans. Chunk IDs outside
-- the scope are left out.
create function public.load_search_chunks(p_index_version_ids uuid[], p_chunk_ids uuid[])
returns table (
  chunk_id uuid, index_version_id uuid, level text, ordinal integer, kind text, parent_chunk_id uuid,
  section_titles text[], text text, elements jsonb
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if p_chunk_ids is null or cardinality(p_chunk_ids) not between 1 and 200 or array_position(p_chunk_ids, null) is not null then
    raise exception 'p_chunk_ids must list 1 to 200 chunks' using errcode = '22023';
  end if;
  return query
    with scope as (
      select * from public.search_scope(p_index_version_ids)
    ), picked as (
      select c.id, c.parent_chunk_id
      from scope s
      join public.chunks c on c.chunk_set_id = s.chunk_set_id and c.level = 'child'
      where c.id = any (p_chunk_ids)
    ), wanted as (
      select p.id from picked p
      union
      select p.parent_chunk_id from picked p where p.parent_chunk_id is not null
    )
    select c.id, s.index_version_id, c.level, c.ordinal, c.kind, c.parent_chunk_id,
      array(
        select h.text
        from unnest(c.section_path) with ordinality as sp(id, n)
        join public.document_elements h on h.build_id = s.build_id and h.id = sp.id
        order by sp.n
      ),
      c.text,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'elementId', ce.element_id, 'chunkStart', ce.char_start, 'chunkEnd', ce.char_end,
          'elementStart', ce.element_start, 'elementEnd', ce.element_end,
          'ordinal', e.ordinal, 'kind', e.kind, 'label', e.label, 'latex', e.latex, 'pdfSpans', e.pdf_spans
        ) order by ce.char_start), '[]'::jsonb)
        from public.chunk_elements ce
        join public.document_elements e on e.build_id = ce.build_id and e.id = ce.element_id
        where ce.chunk_id = c.id
      )
    from wanted w
    join public.chunks c on c.id = w.id
    join scope s on s.chunk_set_id = c.chunk_set_id
    order by s.scope_position, c.level, c.ordinal;
end;
$$;

comment on function public.search_scope(uuid[]) is 'T0049: the ready, active index versions of a scope (validated list); used by the search functions.';
comment on function public.describe_search_scope(uuid[]) is 'T0049: the searchable index versions of a scope, checked by the application before searching.';
comment on function public.search_chunks_dense(uuid[], text, jsonb, integer) is 'T0049 §6.4: exact scoped cosine-distance search (no ANN index).';
comment on function public.search_chunks_fts(uuid[], text, text, boolean, integer) is 'T0049 §6.4: scoped full-text search (english or simple), OR of the question lexemes.';
comment on function public.search_elements_by_label(uuid[], text[], boolean, integer) is 'T0049 §6.4: scoped label lookup (equations, tables, figures, references).';
comment on function public.load_search_chunks(uuid[], uuid[]) is 'T0049 §6.4: chunk text and provenance (elements, ranges, PDF spans) plus section parents.';

revoke all on function public.search_scope(uuid[]) from public, anon, authenticated;
revoke all on function public.describe_search_scope(uuid[]) from public, anon, authenticated;
revoke all on function public.search_chunks_dense(uuid[], text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.search_chunks_fts(uuid[], text, text, boolean, integer) from public, anon, authenticated;
revoke all on function public.search_elements_by_label(uuid[], text[], boolean, integer) from public, anon, authenticated;
revoke all on function public.load_search_chunks(uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.search_scope(uuid[]) to service_role;
grant execute on function public.describe_search_scope(uuid[]) to service_role;
grant execute on function public.search_chunks_dense(uuid[], text, jsonb, integer) to service_role;
grant execute on function public.search_chunks_fts(uuid[], text, text, boolean, integer) to service_role;
grant execute on function public.search_elements_by_label(uuid[], text[], boolean, integer) to service_role;
grant execute on function public.load_search_chunks(uuid[], uuid[]) to service_role;
