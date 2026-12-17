-- T0051 verification SQL (read-only). Run as the database owner after applying 20261118160000_research_conversations.sql.
-- Each query names its expected result.

-- 1. The four tables have RLS on, no policies, and no privileges for anon or authenticated; service_role has the four
--    DML privileges. Expect 4 rows (conversation_papers, conversations, message_citations, messages), each
--    rls = t, policies = 0, anon = f, authenticated = f, service_role = t.
select c.relname, c.relrowsecurity as rls,
  (select count(*) from pg_policy p where p.polrelid = c.oid) as policies,
  has_table_privilege('anon', c.oid, 'select,insert,update,delete') as anon,
  has_table_privilege('authenticated', c.oid, 'select,insert,update,delete') as authenticated,
  has_table_privilege('service_role', c.oid, 'select') and has_table_privilege('service_role', c.oid, 'insert')
    and has_table_privilege('service_role', c.oid, 'update') and has_table_privilege('service_role', c.oid, 'delete') as service_role
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('conversations', 'conversation_papers', 'messages', 'message_citations')
order by c.relname;

-- 2. The eleven functions: security invoker, empty search_path, executable by service_role only. Expect 11 rows:
--    claim_message v, complete_message v, create_conversation v, finish_message v, get_conversation s,
--    get_message s, get_message_by_request s, list_conversation_messages s, list_conversations s,
--    load_citation_documents s, message_view s; all security_definer = f, config = {search_path=""}, anon = f,
--    authenticated = f, service_role = t.
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer, p.proconfig as config,
  p.provolatile as volatility,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('create_conversation', 'list_conversations', 'get_conversation', 'message_view',
  'list_conversation_messages', 'get_message', 'get_message_by_request', 'claim_message', 'complete_message', 'finish_message',
  'load_citation_documents')
order by p.proname;

-- 3. PUBLIC holds no execute privilege on them. Expect 0 rows.
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
where n.nspname = 'public' and a.grantee = 0 and a.privilege_type = 'EXECUTE'
  and p.proname in ('create_conversation', 'list_conversations', 'get_conversation', 'message_view', 'list_conversation_messages',
    'get_message', 'get_message_by_request', 'claim_message', 'complete_message', 'finish_message', 'load_citation_documents');

-- 4. Foreign keys and their delete actions. Expect 7 rows:
--    conversation_papers_conversation_fkey  conversation_papers → conversations (conversation_id, user_id)  c
--    conversation_papers_library_fkey       conversation_papers → library_items (user_id, paper_version_id) c
--    conversations_user_id_fkey             conversations → users (user_id)                                  c
--    message_citations_build_fkey           message_citations → document_builds (build_id, paper_version_id) a
--    message_citations_message_id_fkey      message_citations → messages (message_id)                        c
--    message_citations_paper_version_id_fkey message_citations → paper_versions (paper_version_id)           a
--    messages_conversation_fkey             messages → conversations (conversation_id, user_id)              c
--    confdeltype: c = cascade, a = no action (a cited build or paper version cannot be deleted).
select con.conname, con.conrelid::regclass as from_table, con.confrelid::regclass as to_table,
  (select array_agg(a.attname order by k.n) from unnest(con.conkey) with ordinality as k(attnum, n)
     join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as columns,
  con.confdeltype as on_delete
from pg_constraint con
where con.contype = 'f' and con.conrelid::regclass::text in ('conversations', 'conversation_papers', 'messages', 'message_citations')
order by con.conname;

-- 5. Unique keys that carry the design: one message per (user_id, request_id), one ordinal per conversation, one
--    position per conversation paper, the (id, user_id) key the composite foreign keys use. Expect 9 rows:
--    conversation_papers_pkey, conversation_papers_position_key, conversations_id_user_key, conversations_pkey,
--    message_citations_pkey, message_citations_position_key, messages_ordinal_key, messages_pkey, messages_request_key.
select con.conname, pg_get_constraintdef(con.oid) as definition
from pg_constraint con
where con.contype in ('u', 'p') and con.conrelid::regclass::text in ('conversations', 'conversation_papers', 'messages', 'message_citations')
order by con.conname;

-- 6. The lifecycle check constraints on messages and message_citations. Expect 10 rows: messages_answer,
--    messages_answer_matches, messages_complete_scope, messages_completed_at, messages_error, messages_lease,
--    messages_warning, message_citations_accepted, message_citations_anchor, message_citations_reason (column checks
--    are not listed).
select con.conrelid::regclass as table_name, con.conname
from pg_constraint con
where con.contype = 'c' and con.conname ~ '^(messages|message_citations)_(answer|answer_matches|complete_scope|completed_at|error|lease|warning|accepted|anchor|reason)$'
order by 1, 2;

-- 7. Indexes. Expect 3 rows: conversation_papers_library_idx, conversations_owner_idx, message_citations_build_idx.
select indexname, indexdef from pg_indexes
where schemaname = 'public' and indexname in ('conversations_owner_idx', 'conversation_papers_library_idx', 'message_citations_build_idx')
order by 1;
