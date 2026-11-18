-- T0051 (Milestone 16, plan §8.7, §9.3–9.5, §10–10.2, §11.2): private research conversations, their messages and the
-- validated citations of each answer.
--
-- Everything here is private per account. conversations.user_id cascades from auth.users; conversation_papers,
-- messages and message_citations cascade from their conversation or message. A conversation's papers are proved to be
-- in the owner's library by a composite foreign key to library_items (user_id, paper_version_id), so removing a paper
-- from the library also removes it from that account's conversations (§9.4). Messages carry user_id and a composite
-- key to their conversation, so a message can never sit in another account's conversation.
--
-- Idempotency (§10.2): messages are unique per (user_id, request_id). claim_message() returns the existing row for a
-- repeated request ID instead of inserting a second one, so a retry can be answered from storage without an AI call.
--
-- Lifecycle (§8.7, §11.2): a message is inserted 'pending' with a lease before any AI work, and ends 'complete',
-- 'failed' or 'cancelled'. A pending row whose lease has expired (the server died mid-answer) is reported as failed
-- with INTERRUPTED by every read, is written as failed by the next claim of the same request ID, and can no longer be
-- completed, so no message stays 'pending' forever.
--
-- Citations (§8.5, §9.5): each row keeps the element reference (build_id, element_ids) and the parser-independent
-- pdf_anchor of a verified citation. build_id has no cascade, so a build that an answer cites cannot be deleted (F062).
--
-- As with every other table, browser roles have no direct access: RLS is on with no policies, privileges are revoked
-- from the API roles, and server code uses the service role after requireApiUser(). Functions are security invoker
-- with an empty search_path. They assume READ COMMITTED (the Supabase Data API default).

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text check (title is null or char_length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  -- The last time a message was asked; orders the conversation list.
  updated_at timestamptz not null default now(),
  -- Lets conversation_papers and messages prove that they belong to the conversation's owner.
  constraint conversations_id_user_key unique (id, user_id)
);
-- Serves list_conversations' newest-first keyset pages.
create index conversations_owner_idx on public.conversations (user_id, updated_at desc, id desc);

create table public.conversation_papers (
  conversation_id uuid not null,
  user_id uuid not null,
  paper_version_id uuid not null,
  -- The order the papers were given in (0-based); at most five papers per conversation (§10.2).
  position smallint not null check (position between 0 and 4),
  constraint conversation_papers_pkey primary key (conversation_id, paper_version_id),
  constraint conversation_papers_position_key unique (conversation_id, position),
  constraint conversation_papers_conversation_fkey foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade,
  constraint conversation_papers_library_fkey foreign key (user_id, paper_version_id)
    references public.library_items(user_id, paper_version_id) on delete cascade
);
-- Serves the library cascade and list_conversations' paper filter.
create index conversation_papers_library_idx on public.conversation_papers (user_id, paper_version_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  user_id uuid not null,
  -- The client's idempotency key (§10.2).
  request_id uuid not null,
  -- 1, 2, ... within the conversation, assigned under the conversation's row lock.
  ordinal integer not null check (ordinal >= 1),
  -- ResearchModeSchema in src/lib/research/contracts.ts. T0051 asks only in 'ask' mode; the others need a selection.
  mode text not null check (mode in ('ask', 'explain_selection', 'find_support', 'explain_equation', 'critique', 'compare_selection', 'custom')),
  depth text not null check (depth in ('brief', 'standard', 'detailed')),
  question text not null check (char_length(question) between 1 and 2000),
  -- Reserved for the selection modes and attached notes of later tickets (plan §9.3); T0051 always stores the defaults.
  selection_anchor jsonb check (selection_anchor is null or (jsonb_typeof(selection_anchor) = 'object' and octet_length(selection_anchor::text) <= 32768)),
  attached_annotation_ids uuid[] not null default '{}' check (cardinality(attached_annotation_ids) <= 5 and array_position(attached_annotation_ids, null) is null),
  status text not null default 'pending' check (status in ('pending', 'complete', 'failed', 'cancelled')),
  -- Set exactly while pending: after this instant the request is treated as interrupted.
  lease_expires_at timestamptz,
  outcome text check (outcome in ('answered', 'partial', 'insufficient_evidence')),
  -- 'unverified_claims': most paper claims were still downgraded after the one repair (§8.5).
  warning text check (warning in ('unverified_claims')),
  -- The validated AnswerMessage (contracts.ts), citations with their statuses included.
  answer jsonb check (answer is null or (jsonb_typeof(answer) = 'object' and octet_length(answer::text) <= 1048576)),
  -- For failed and cancelled messages: an UPPER_SNAKE code; the safe message is chosen by the application.
  error_code text check (error_code is null or (char_length(error_code) <= 64 and error_code ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$')),
  -- The index versions the evidence came from (pins the evidence version, §9.3).
  index_version_ids uuid[] not null default '{}' check (cardinality(index_version_ids) <= 5 and array_position(index_version_ids, null) is null),
  -- [{id, paperVersionId, buildId, elementIds, textSha256}] per evidence item; never the evidence text.
  evidence_snapshot jsonb check (evidence_snapshot is null or (jsonb_typeof(evidence_snapshot) = 'array' and octet_length(evidence_snapshot::text) <= 65536)),
  -- Retrieval diagnostics: config version and hash, degraded reason, weak flag, counts and timings.
  retrieval jsonb check (retrieval is null or (jsonb_typeof(retrieval) = 'object' and octet_length(retrieval::text) <= 16384)),
  model text check (model is null or char_length(model) between 1 and 100),
  prompt_version text check (prompt_version is null or char_length(prompt_version) between 1 and 100),
  usage jsonb check (usage is null or (jsonb_typeof(usage) = 'object' and octet_length(usage::text) <= 4096)),
  latency_ms integer check (latency_ms >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint messages_request_key unique (user_id, request_id),
  constraint messages_ordinal_key unique (conversation_id, ordinal),
  constraint messages_conversation_fkey foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade,
  constraint messages_lease check ((status = 'pending') = (lease_expires_at is not null)),
  constraint messages_completed_at check ((status = 'pending') = (completed_at is null)),
  constraint messages_answer check ((status = 'complete') = (answer is not null) and (answer is null) = (outcome is null)),
  constraint messages_answer_matches check (answer is null or (answer->>'id' = id::text and answer->>'outcome' = outcome)),
  constraint messages_complete_scope check (status <> 'complete' or cardinality(index_version_ids) >= 1),
  constraint messages_warning check (warning is null or status = 'complete'),
  constraint messages_error check ((status in ('failed', 'cancelled')) = (error_code is not null))
);
-- messages_ordinal_key (conversation_id, ordinal) serves the conversation's history pages.

create table public.message_citations (
  message_id uuid not null references public.messages(id) on delete cascade,
  -- 0-based position over all citations of the answer, in block order.
  ordinal integer not null check (ordinal >= 0),
  block_index integer not null check (block_index between 0 and 11),
  citation_index integer not null check (citation_index >= 0),
  -- As generated; a rejected citation's ID may be malformed (stored truncated to 64 characters).
  evidence_id text not null check (char_length(evidence_id) <= 64),
  paper_version_id uuid references public.paper_versions(id),
  build_id uuid,
  element_ids text[] not null default '{}' check (cardinality(element_ids) <= 200 and array_position(element_ids, null) is null),
  -- As generated (a rejected quote is stored truncated to 1,000 characters).
  quote text not null check (char_length(quote) <= 1000),
  page integer check (page > 0),
  -- The PdfTextAnchor of a verified citation (contracts.ts), for navigation.
  pdf_anchor jsonb check (pdf_anchor is null or (jsonb_typeof(pdf_anchor) = 'object' and octet_length(pdf_anchor::text) <= 65536)),
  status text not null check (status in ('verified', 'element_only', 'unlocated', 'rejected')),
  reason text check (reason in ('malformed', 'unknown_id', 'unauthorized', 'quote_not_found')),
  constraint message_citations_pkey primary key (message_id, ordinal),
  constraint message_citations_position_key unique (message_id, block_index, citation_index),
  -- No cascade: a cited build cannot be deleted while an answer cites it (§9.4). The build is the cited version's.
  constraint message_citations_build_fkey foreign key (build_id, paper_version_id) references public.document_builds(id, paper_version_id),
  constraint message_citations_reason check ((status = 'rejected') = (reason is not null)),
  constraint message_citations_accepted check (status = 'rejected' or paper_version_id is not null),
  constraint message_citations_anchor check ((status = 'verified') = (pdf_anchor is not null) and (status = 'verified') = (page is not null))
);
-- For the retention task (F062): which builds are still cited.
create index message_citations_build_idx on public.message_citations (build_id) where build_id is not null;

alter table public.conversations enable row level security;
alter table public.conversation_papers enable row level security;
alter table public.messages enable row level security;
alter table public.message_citations enable row level security;
revoke all on public.conversations from public, anon, authenticated;
revoke all on public.conversation_papers from public, anon, authenticated;
revoke all on public.messages from public, anon, authenticated;
revoke all on public.message_citations from public, anon, authenticated;
grant select, insert, update, delete on public.conversations to service_role;
grant select, insert, update, delete on public.conversation_papers to service_role;
grant select, insert, update, delete on public.messages to service_role;
grant select, insert, update, delete on public.message_citations to service_role;

comment on table public.conversations is 'T0051 private research conversations; cascade from auth.users; server-role access only.';
comment on table public.conversation_papers is 'T0051 private: the paper versions a conversation asks about, each in the owner''s library; server-role access only.';
comment on table public.messages is 'T0051 private questions and validated answers, idempotent per (user_id, request_id); server-role access only.';
comment on table public.message_citations is 'T0051 private validated citations of an answer, with element refs and pdf_anchor; server-role access only.';

-- ---------------------------------------------------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------------------------------------------------

-- Creates a conversation over 1 to 5 distinct paper versions of the account's library, in the order given. Returns no
-- row when any version is not in the account's library (the route answers 404 either way).
create function public.create_conversation(p_user_id uuid, p_paper_version_ids uuid[], p_title text)
returns table (id uuid, title text, created_at timestamptz, updated_at timestamptz, paper_version_ids uuid[])
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_id uuid;
begin
  if p_paper_version_ids is null or cardinality(p_paper_version_ids) not between 1 and 5
     or array_position(p_paper_version_ids, null) is not null
     or (select count(distinct x) from unnest(p_paper_version_ids) as ids(x)) <> cardinality(p_paper_version_ids) then
    raise exception 'p_paper_version_ids must list 1 to 5 distinct paper versions' using errcode = '22023';
  end if;
  if (select count(*) from public.library_items li where li.user_id = p_user_id and li.paper_version_id = any (p_paper_version_ids))
     <> cardinality(p_paper_version_ids) then
    return;
  end if;
  insert into public.conversations (user_id, title) values (p_user_id, p_title) returning conversations.id into v_id;
  insert into public.conversation_papers (conversation_id, user_id, paper_version_id, position)
    select v_id, p_user_id, s.pv, (s.n - 1)::smallint from unnest(p_paper_version_ids) with ordinality as s(pv, n);
  return query
    select c.id, c.title, c.created_at, c.updated_at, p_paper_version_ids from public.conversations c where c.id = v_id;
end;
$$;

-- One newest-first page of the account's conversations (by last activity), optionally only those that include one
-- paper version. The cursor is the last row's (updated_at, id).
create function public.list_conversations(
  p_user_id uuid, p_limit integer, p_paper_version_id uuid default null,
  p_before_updated_at timestamptz default null, p_before_id uuid default null
) returns table (id uuid, title text, created_at timestamptz, updated_at timestamptz, paper_version_ids uuid[])
language sql stable security invoker set search_path = '' as $$
  select c.id, c.title, c.created_at, c.updated_at,
    coalesce((select array_agg(cp.paper_version_id order by cp.position) from public.conversation_papers cp where cp.conversation_id = c.id), '{}')
  from public.conversations c
  where c.user_id = p_user_id
    and (p_paper_version_id is null or exists (
      select 1 from public.conversation_papers cp
      where cp.conversation_id = c.id and cp.user_id = p_user_id and cp.paper_version_id = p_paper_version_id))
    and (p_before_updated_at is null or (c.updated_at, c.id) < (p_before_updated_at, p_before_id))
  order by c.updated_at desc, c.id desc
  limit least(greatest(p_limit, 1), 51);
$$;

-- One of the account's conversations, or no row.
create function public.get_conversation(p_user_id uuid, p_conversation_id uuid)
returns table (id uuid, title text, created_at timestamptz, updated_at timestamptz, paper_version_ids uuid[])
language sql stable security invoker set search_path = '' as $$
  select c.id, c.title, c.created_at, c.updated_at,
    coalesce((select array_agg(cp.paper_version_id order by cp.position) from public.conversation_papers cp where cp.conversation_id = c.id), '{}')
  from public.conversations c
  where c.id = p_conversation_id and c.user_id = p_user_id;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------------------------------------------------

-- Every read of a message goes through this view of the row: a pending row whose lease has expired is reported as
-- failed with INTERRUPTED (and has no lease), so a reader never sees a request that will not finish as running.
create function public.message_view(p_user_id uuid)
returns table (
  id uuid, conversation_id uuid, request_id uuid, ordinal integer, mode text, depth text, question text, status text,
  lease_expires_at timestamptz, outcome text, warning text, answer jsonb, error_code text, created_at timestamptz,
  completed_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select m.id, m.conversation_id, m.request_id, m.ordinal, m.mode, m.depth, m.question,
    case when m.status = 'pending' and m.lease_expires_at <= now() then 'failed' else m.status end,
    case when m.status = 'pending' and m.lease_expires_at <= now() then null else m.lease_expires_at end,
    m.outcome, m.warning, m.answer,
    case when m.status = 'pending' and m.lease_expires_at <= now() then 'INTERRUPTED' else m.error_code end,
    m.created_at,
    case when m.status = 'pending' and m.lease_expires_at <= now() then m.lease_expires_at else m.completed_at end
  from public.messages m
  where m.user_id = p_user_id;
$$;

-- One page of a conversation's messages, newest first: those with an ordinal below p_before_ordinal (all when null).
-- Returns nothing for a conversation of another account.
create function public.list_conversation_messages(p_user_id uuid, p_conversation_id uuid, p_limit integer, p_before_ordinal integer default null)
returns table (
  id uuid, conversation_id uuid, request_id uuid, ordinal integer, mode text, depth text, question text, status text,
  lease_expires_at timestamptz, outcome text, warning text, answer jsonb, error_code text, created_at timestamptz,
  completed_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select v.* from public.message_view(p_user_id) v
  where v.conversation_id = p_conversation_id and (p_before_ordinal is null or v.ordinal < p_before_ordinal)
  order by v.ordinal desc
  limit least(greatest(p_limit, 1), 51);
$$;

-- One of the account's messages by ID, or no row.
create function public.get_message(p_user_id uuid, p_message_id uuid)
returns table (
  id uuid, conversation_id uuid, request_id uuid, ordinal integer, mode text, depth text, question text, status text,
  lease_expires_at timestamptz, outcome text, warning text, answer jsonb, error_code text, created_at timestamptz,
  completed_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select v.* from public.message_view(p_user_id) v where v.id = p_message_id;
$$;

-- The account's message for a request ID, or no row (§10.2 idempotency lookup, before any other work).
create function public.get_message_by_request(p_user_id uuid, p_request_id uuid)
returns table (
  id uuid, conversation_id uuid, request_id uuid, ordinal integer, mode text, depth text, question text, status text,
  lease_expires_at timestamptz, outcome text, warning text, answer jsonb, error_code text, created_at timestamptz,
  completed_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select v.* from public.message_view(p_user_id) v where v.request_id = p_request_id;
$$;

-- Inserts a pending message for a new request ID in the account's conversation, with the next ordinal and a lease of
-- p_lease_seconds; or returns the account's existing message for that request ID (created = false), which may be in
-- another conversation or for another question (the application refuses those). A stale pending row for the request
-- is first written as failed (INTERRUPTED). Returns no row when the conversation is not the account's.
--
-- Concurrency: the conversation row is locked first, so ordinals in one conversation are assigned one at a time; two
-- calls with the same request ID converge on one row through ON CONFLICT DO NOTHING (the second waits for the first).
create function public.claim_message(
  p_user_id uuid, p_conversation_id uuid, p_request_id uuid, p_mode text, p_depth text, p_question text, p_lease_seconds integer
) returns table (
  id uuid, conversation_id uuid, request_id uuid, ordinal integer, mode text, depth text, question text, status text,
  lease_expires_at timestamptz, outcome text, warning text, answer jsonb, error_code text, created_at timestamptz,
  completed_at timestamptz, created boolean
)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_id uuid;
begin
  if p_request_id is null then
    raise exception 'p_request_id is required' using errcode = '22023';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 1 and 900 then
    raise exception 'p_lease_seconds must be between 1 and 900' using errcode = '22023';
  end if;
  perform 1 from public.conversations c where c.id = p_conversation_id and c.user_id = p_user_id for update;
  if not found then
    return;
  end if;
  update public.messages m
    set status = 'failed', error_code = 'INTERRUPTED', completed_at = m.lease_expires_at, lease_expires_at = null
    where m.user_id = p_user_id and m.request_id = p_request_id and m.status = 'pending' and m.lease_expires_at <= now();
  insert into public.messages (conversation_id, user_id, request_id, ordinal, mode, depth, question, lease_expires_at)
    select p_conversation_id, p_user_id, p_request_id, coalesce(max(m.ordinal), 0) + 1, p_mode, p_depth, p_question,
      now() + make_interval(secs => p_lease_seconds)
    from public.messages m where m.conversation_id = p_conversation_id
    on conflict on constraint messages_request_key do nothing
    returning messages.id into v_id;
  if v_id is not null then
    update public.conversations c set updated_at = now() where c.id = p_conversation_id;
  end if;
  return query
    select v.*, v_id is not null from public.message_view(p_user_id) v where v.request_id = p_request_id;
end;
$$;

-- Completes a pending message whose lease has not expired, with its validated answer and citations, in one
-- transaction (§11.2). Returns false (and changes nothing) when the message is not the account's, is no longer
-- pending, or its lease has expired. Every index version must be one of the conversation's papers, and every
-- accepted citation must cite one of those versions.
--
-- p_citations: [{blockIndex, citationIndex, evidenceId, paperVersionId?, buildId?, elementIds, quote, page?,
-- pdfAnchor?, status, reason?}] in answer order (at most 400).
create function public.complete_message(
  p_user_id uuid, p_message_id uuid, p_outcome text, p_warning text, p_answer jsonb, p_index_version_ids uuid[],
  p_evidence_snapshot jsonb, p_retrieval jsonb, p_model text, p_prompt_version text, p_usage jsonb, p_latency_ms integer,
  p_citations jsonb
) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_conversation_id uuid;
begin
  if p_index_version_ids is null or cardinality(p_index_version_ids) not between 1 and 5 or array_position(p_index_version_ids, null) is not null then
    raise exception 'p_index_version_ids must list 1 to 5 index versions' using errcode = '22023';
  end if;
  if jsonb_typeof(p_citations) is distinct from 'array' or jsonb_array_length(p_citations) > 400 then
    raise exception 'p_citations must be an array of at most 400 citations' using errcode = '22023';
  end if;
  select m.conversation_id into v_conversation_id
    from public.messages m
    where m.id = p_message_id and m.user_id = p_user_id and m.status = 'pending' and m.lease_expires_at > now()
    for update;
  if v_conversation_id is null then
    return false;
  end if;
  if (select count(*) from public.index_versions iv
      join public.conversation_papers cp on cp.paper_version_id = iv.paper_version_id
        and cp.conversation_id = v_conversation_id and cp.user_id = p_user_id
      where iv.id = any (p_index_version_ids)) <> cardinality(p_index_version_ids) then
    raise exception 'every index version must belong to a paper of the conversation' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_citations) c
    where c->>'status' <> 'rejected' and not exists (
      select 1 from public.index_versions iv where iv.id = any (p_index_version_ids) and iv.paper_version_id = (c->>'paperVersionId')::uuid)
  ) then
    raise exception 'an accepted citation cites a paper version outside the answer''s index versions' using errcode = '22023';
  end if;
  update public.messages m
    set status = 'complete', outcome = p_outcome, warning = p_warning, answer = p_answer, index_version_ids = p_index_version_ids,
      evidence_snapshot = p_evidence_snapshot, retrieval = p_retrieval, model = p_model, prompt_version = p_prompt_version,
      usage = p_usage, latency_ms = p_latency_ms, lease_expires_at = null, completed_at = now()
    where m.id = p_message_id;
  insert into public.message_citations (
    message_id, ordinal, block_index, citation_index, evidence_id, paper_version_id, build_id, element_ids, quote, page,
    pdf_anchor, status, reason
  )
    select p_message_id, (c.n - 1)::integer, (c.value->>'blockIndex')::integer, (c.value->>'citationIndex')::integer,
      c.value->>'evidenceId', (c.value->>'paperVersionId')::uuid, (c.value->>'buildId')::uuid,
      coalesce((select array_agg(e order by i) from jsonb_array_elements_text(c.value->'elementIds') with ordinality as x(e, i)), '{}'),
      c.value->>'quote', (c.value->>'page')::integer, c.value->'pdfAnchor', c.value->>'status', c.value->>'reason'
    from jsonb_array_elements(p_citations) with ordinality as c(value, n);
  return true;
end;
$$;

-- Ends a pending message as failed or cancelled (whether or not its lease has expired). Returns false when the
-- message is not the account's or is no longer pending.
create function public.finish_message(p_user_id uuid, p_message_id uuid, p_status text, p_error_code text, p_latency_ms integer)
returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_status is null or p_status not in ('failed', 'cancelled') then
    raise exception 'p_status must be failed or cancelled' using errcode = '22023';
  end if;
  update public.messages m
    set status = p_status, error_code = p_error_code, latency_ms = p_latency_ms, lease_expires_at = null, completed_at = now()
    where m.id = p_message_id and m.user_id = p_user_id and m.status = 'pending'
    returning m.id into v_id;
  return v_id is not null;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Citation location (§8.5 step 5)
-- ---------------------------------------------------------------------------------------------------------------

-- The parts of builds that citation location needs for one answer: per requested build, its identity and PDF hash, its
-- paper's metadata, the requested elements, and every page those elements' PDF spans touch. Only builds of the given
-- index versions are returned (the application takes those from the authorized search scope). Offsets stay UTF-16
-- (see the T0046 migration). p_refs: [{"buildId": uuid, "elementIds": [text]}], at most 5 builds and 400 elements each.
create function public.load_citation_documents(p_index_version_ids uuid[], p_refs jsonb)
returns table (
  build_id uuid, paper_version_id uuid, builder_version text, extractor_version text, pdf_sha256 text, quality jsonb,
  arxiv_id text, version integer, title text, authors jsonb, license_url text, pages jsonb, elements jsonb
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if p_index_version_ids is null or cardinality(p_index_version_ids) not between 1 and 5 or array_position(p_index_version_ids, null) is not null then
    raise exception 'p_index_version_ids must list 1 to 5 index versions' using errcode = '22023';
  end if;
  if jsonb_typeof(p_refs) is distinct from 'array' or jsonb_array_length(p_refs) not between 1 and 5
     or exists (select 1 from jsonb_array_elements(p_refs) r
       where jsonb_typeof(r->'elementIds') is distinct from 'array' or jsonb_array_length(r->'elementIds') not between 1 and 400) then
    raise exception 'p_refs must list 1 to 5 builds with 1 to 400 element IDs each' using errcode = '22023';
  end if;
  return query
    with refs as (
      select (r->>'buildId')::uuid as build_id, array(select jsonb_array_elements_text(r->'elementIds')) as element_ids
      from jsonb_array_elements(p_refs) r
    ),
    builds as (
      select distinct b.id, b.paper_version_id, b.builder_version, b.extractor_version, sf.sha256, b.quality, refs.element_ids
      from refs
      join public.index_versions iv on iv.build_id = refs.build_id and iv.id = any (p_index_version_ids)
      join public.document_builds b on b.id = refs.build_id
      join public.source_files sf on sf.id = b.pdf_source_id
    ),
    picked as (
      select e.*, b.id as bid from builds b join public.document_elements e on e.build_id = b.id and e.id = any (b.element_ids)
    )
    select b.id, b.paper_version_id, b.builder_version, b.extractor_version, b.sha256, b.quality,
      p.arxiv_id, pv.version, pv.title, pv.authors, pv.license_url,
      coalesce((
        select jsonb_agg(jsonb_build_object('page', dp.page_number, 'viewBox', to_jsonb(dp.view_box), 'rotation', dp.rotation,
          'text', dp.text, 'lineBoxes', dp.line_boxes) order by dp.page_number)
        from public.document_pages dp
        where dp.build_id = b.id and dp.page_number in (
          select (s->>'page')::integer from picked e cross join lateral jsonb_array_elements(e.pdf_spans) s where e.bid = b.id)
      ), '[]'::jsonb),
      coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id, 'ordinal', e.ordinal, 'kind', e.kind,
          'sectionPath', to_jsonb(e.section_path), 'text', e.text, 'latex', e.latex, 'label', e.label, 'htmlRef', e.html_ref,
          'pdfSpans', e.pdf_spans, 'boxes', e.boxes,
          'location', jsonb_build_object('status', e.location_status, 'confidence', e.location_confidence),
          'source', e.source, 'attrs', case when e.attrs = '{}'::jsonb then null else e.attrs end)) order by e.ordinal)
        from picked e where e.bid = b.id
      ), '[]'::jsonb)
    from builds b
    join public.paper_versions pv on pv.id = b.paper_version_id
    join public.papers p on p.id = pv.paper_id
    order by b.id;
end;
$$;

revoke all on function public.create_conversation(uuid, uuid[], text) from public, anon, authenticated;
revoke all on function public.list_conversations(uuid, integer, uuid, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.get_conversation(uuid, uuid) from public, anon, authenticated;
revoke all on function public.message_view(uuid) from public, anon, authenticated;
revoke all on function public.list_conversation_messages(uuid, uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.get_message(uuid, uuid) from public, anon, authenticated;
revoke all on function public.get_message_by_request(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_message(uuid, uuid, uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.complete_message(uuid, uuid, text, text, jsonb, uuid[], jsonb, jsonb, text, text, jsonb, integer, jsonb) from public, anon, authenticated;
revoke all on function public.finish_message(uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.load_citation_documents(uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.create_conversation(uuid, uuid[], text) to service_role;
grant execute on function public.list_conversations(uuid, integer, uuid, timestamptz, uuid) to service_role;
grant execute on function public.get_conversation(uuid, uuid) to service_role;
grant execute on function public.message_view(uuid) to service_role;
grant execute on function public.list_conversation_messages(uuid, uuid, integer, integer) to service_role;
grant execute on function public.get_message(uuid, uuid) to service_role;
grant execute on function public.get_message_by_request(uuid, uuid) to service_role;
grant execute on function public.claim_message(uuid, uuid, uuid, text, text, text, integer) to service_role;
grant execute on function public.complete_message(uuid, uuid, text, text, jsonb, uuid[], jsonb, jsonb, text, text, jsonb, integer, jsonb) to service_role;
grant execute on function public.finish_message(uuid, uuid, text, text, integer) to service_role;
grant execute on function public.load_citation_documents(uuid[], jsonb) to service_role;
