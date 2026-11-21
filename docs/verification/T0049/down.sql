-- T0049 down script: removes the six functions 20261118150000_hybrid_search.sql creates. It changes no table and
-- deletes no data. Run it before T0048's down script.
drop function if exists public.load_search_chunks(uuid[], uuid[]);
drop function if exists public.search_elements_by_label(uuid[], text[], boolean, integer);
drop function if exists public.search_chunks_fts(uuid[], text, text, boolean, integer);
drop function if exists public.search_chunks_dense(uuid[], text, jsonb, integer);
drop function if exists public.describe_search_scope(uuid[]);
drop function if exists public.search_scope(uuid[]);
