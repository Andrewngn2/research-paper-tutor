-- T0049 retrieval latency, measured INSIDE the database (clock_timestamp around each call; no network, no PostgREST).
-- For a DISPOSABLE database after `node docs/verification/T0049/real-search.mts seed`: it picks the ready, active index
-- version with the most children (the seeded latency scope, 512 children) and calls the search functions as
-- search.ts does for one question: describe_search_scope, dense (30), English and simple full-text search (30 each),
-- label lookup (20) and the provenance load of a 40-chunk pool. Read-only.
--
--   psql -X -v iterations=200 -f docs/verification/T0049/latency.sql
--
-- Reports p50 / p95 / max in milliseconds per function and for their SUM per iteration (an upper bound: search.ts
-- runs the four searches in parallel, and the hosted path adds one Data API round trip per stage, about four
-- sequential stages). The first 5 iterations are discarded as warm-up. The acceptance target (§6.4, T0049) is
-- p95 < 100 ms at 500 chunks on the hosted disposable project with pgvector; with the local stub `<=>` (SQL
-- arithmetic on text literals) the dense numbers are meaningless.
\set ON_ERROR_STOP 1
\if :{?iterations}
\else
\set iterations 100
\endif
select set_config('t0049.iterations', :'iterations', false);
set role service_role;

do $$
declare
  n integer := current_setting('t0049.iterations')::integer;
  iv uuid;
  ids uuid[];
  children integer;
  q jsonb;
  pool uuid[];
  questions text[] := array[
    'What is the lattice thermal conductivity anisotropy and what causes it?',
    'How does feedback change the Fano factor and the clock precision bound?',
    'Which baselines does the model outperform on temporal edits?',
    'What does the holographic entropy attractor depend on?'];
  question text;
  t timestamptz;
  ms double precision;
  total double precision;
  timings jsonb := '{}';
  name text;
  r record;
begin
  select i.id, s.chunk_count into iv, children
  from public.index_versions i
  join public.paper_versions v on v.active_index_version_id = i.id
  join public.chunk_sets s on s.id = i.chunk_set_id
  where i.status = 'ready' order by s.chunk_count desc, i.id limit 1;
  if iv is null then raise exception 'no published index version; run real-search.mts seed first'; end if;
  ids := array[iv];
  -- A query vector of the right shape: one stored embedding (its text form '[x,…]' is a JSON array).
  select e.embedding::text::jsonb into q
  from public.chunk_embeddings e join public.chunks c on c.id = e.chunk_id join public.index_versions i on i.chunk_set_id = c.chunk_set_id
  where i.id = iv order by c.ordinal limit 1 offset 7;
  raise notice 'scope: index version %, % children, % iterations', iv, children, n;

  for k in 1 .. n + 5 loop
    question := questions[1 + k % cardinality(questions)];
    total := 0;
    foreach name in array array['describe', 'dense', 'fts_english', 'fts_simple', 'label', 'load'] loop
      t := clock_timestamp();
      case name
        when 'describe' then perform count(*) from public.describe_search_scope(ids);
        when 'dense' then
          select array_agg(chunk_id) into pool from public.search_chunks_dense(ids, 'gemini-embedding-2@768', q, 30);
        when 'fts_english' then
          select pool || array_agg(chunk_id) into pool from public.search_chunks_fts(ids, question, 'english', false, 30);
        when 'fts_simple' then
          select pool || array_agg(chunk_id) into pool from public.search_chunks_fts(ids, question, 'simple', false, 30);
        when 'label' then perform count(*) from public.search_elements_by_label(ids, array['table 2', '(3)'], false, 20);
        when 'load' then
          perform count(*) from public.load_search_chunks(ids, (select array_agg(distinct x) from (select unnest(pool) x limit 40) p));
      end case;
      ms := extract(epoch from clock_timestamp() - t) * 1000;
      total := total + ms;
      if k > 5 then timings := jsonb_set(timings, array[name], coalesce(timings->name, '[]') || to_jsonb(ms)); end if;
    end loop;
    if k > 5 then timings := jsonb_set(timings, array['sum'], coalesce(timings->'sum', '[]') || to_jsonb(total)); end if;
  end loop;

  for r in
    select key, round(percentile_cont(0.5) within group (order by v)::numeric, 2) as p50,
      round(percentile_cont(0.95) within group (order by v)::numeric, 2) as p95, round(max(v)::numeric, 2) as max
    from jsonb_each(timings) e, lateral (select value::double precision as v from jsonb_array_elements_text(e.value)) x
    group by key order by key
  loop
    raise notice '% p50 % ms, p95 % ms, max % ms', rpad(r.key, 12), r.p50, r.p95, r.max;
  end loop;
end $$;

reset role;

-- The plans of the two main queries, written out as the functions run them (for the owner to read on pgvector):
-- expect an index scan of chunks_set_level_ordinal_key (or a bitmap scan) for the scope, a join to
-- chunk_embeddings_pkey, and a sort of ≤ 512 distances; no ANN index exists.
select i.id as iv, i.chunk_set_id as set_id, i.embedding_space_id as space,
  (select e.embedding from public.chunk_embeddings e join public.chunks c on c.id = e.chunk_id
   where c.chunk_set_id = i.chunk_set_id order by c.ordinal limit 1 offset 7) as q
from public.index_versions i join public.chunk_sets s on s.id = i.chunk_set_id
join public.paper_versions v on v.active_index_version_id = i.id
where i.status = 'ready' order by s.chunk_count desc, i.id limit 1 \gset
-- A generic plan, so the 768-number literal is printed as $1.
set plan_cache_mode = force_generic_plan;
prepare t0049_dense(extensions.vector, uuid, text) as
select c.id, (e.embedding operator(extensions.<=>) $1) as distance
from public.chunks c
join public.chunk_embeddings e on e.chunk_id = c.id and e.embedding_space_id = $3
where c.chunk_set_id = $2 and c.level = 'child' and c.kind <> 'reference'
order by 2, c.ordinal limit 30;
explain (analyze, buffers, costs off) execute t0049_dense(:'q', :'set_id', :'space');
prepare t0049_fts(uuid) as
select c.id, ts_rank_cd(c.fts, q, 32) as score
from public.chunks c, (select to_tsquery('english', 'lattic | thermal | conduct | anisotropi | caus') as q) x
where c.chunk_set_id = $1 and c.level = 'child' and c.kind <> 'reference' and c.fts @@ x.q
order by 2 desc, c.ordinal limit 30;
explain (analyze, buffers, costs off) execute t0049_fts(:'set_id');
deallocate t0049_dense;
deallocate t0049_fts;
reset plan_cache_mode;
