-- T0049 verification SQL (read-only). Run as the database owner after applying 20261118150000_hybrid_search.sql.
-- Each query names its expected result.

-- 1. The six functions: security invoker, empty search_path, stable (read-only), executable by service_role only.
--    Expect 6 rows: describe_search_scope, load_search_chunks, search_chunks_dense, search_chunks_fts,
--    search_elements_by_label, search_scope; all security_definer = false, config = {search_path=""},
--    volatility = s, anon = false, authenticated = false, service_role = true.
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer, p.proconfig as config,
  p.provolatile as volatility,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('search_scope', 'describe_search_scope', 'search_chunks_dense', 'search_chunks_fts',
  'search_elements_by_label', 'load_search_chunks')
order by p.proname;

-- 2. PUBLIC holds no execute privilege on them. Expect 0 rows.
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
where n.nspname = 'public' and a.grantee = 0 and a.privilege_type = 'EXECUTE'
  and p.proname in ('search_scope', 'describe_search_scope', 'search_chunks_dense', 'search_chunks_fts', 'search_elements_by_label', 'load_search_chunks');

-- 3. No function takes a user, build or chunk set: every scope argument is p_index_version_ids uuid[]. Expect 6 rows,
--    each with p_index_version_ids first.
select p.proname, p.proargnames[1] as first_argument, format_type(p.proargtypes[0], null) as first_type
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('search_scope', 'describe_search_scope', 'search_chunks_dense', 'search_chunks_fts',
  'search_elements_by_label', 'load_search_chunks')
order by p.proname;

-- 4. The dense function uses pgvector's cosine-distance operator, schema-qualified. Expect true.
select pg_get_functiondef('public.search_chunks_dense(uuid[], text, jsonb, integer)'::regprocedure) like '%operator(extensions.<=>)%' as uses_cosine;

-- 5. The operator exists in the extensions schema (pgvector on Supabase; the stub locally). Expect 1 row:
--    <=>, extensions, extensions.vector, extensions.vector, double precision.
select o.oprname, n.nspname, format_type(o.oprleft, null) as left_type, format_type(o.oprright, null) as right_type,
  format_type(o.oprresult, null) as result_type
from pg_operator o join pg_namespace n on n.oid = o.oprnamespace
where o.oprname = '<=>' and n.nspname = 'extensions' and format_type(o.oprleft, null) like '%vector';

-- 6. Still no ANN index (plan §6.4, ADR-06): the chunk_embeddings indexes are its primary key only. Expect 1 row:
--    chunk_embeddings_pkey.
select indexname from pg_indexes where schemaname = 'public' and tablename = 'chunk_embeddings' order by 1;

-- 7. The indexes the search functions rely on exist. Expect 5 rows: chunks_set_level_ordinal_key, chunks_fts_idx,
--    chunks_fts_simple_idx, document_elements_label_idx, chunk_elements_pkey.
select indexname from pg_indexes where schemaname = 'public'
  and indexname in ('chunks_set_level_ordinal_key', 'chunks_fts_idx', 'chunks_fts_simple_idx', 'document_elements_label_idx', 'chunk_elements_pkey')
order by 1;
