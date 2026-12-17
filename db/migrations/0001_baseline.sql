-- HUGRPT baseline schema for plain PostgreSQL 16+ with pgvector (T0136).
--
-- Squashed, in order, from the 23 files that were in supabase/migrations/ (see git history before T0138b).
-- Only Supabase-specific statements were removed: role grants and revokes for anon/authenticated/service_role,
-- row level security switches, Storage buckets and policies, and the pg_cron retention job. Every reference to
-- auth.users now points at public.app_users. Tables, indexes, constraints, triggers and SQL functions are unchanged.
-- Each section below starts with the name of the migration it came from.

create schema if not exists extensions;

-- The people who use this install. A local install has exactly one, seeded here; there is no sign-in.
create table public.app_users (
  id uuid primary key,
  created_at timestamptz not null default now()
);
comment on table public.app_users is 'T0136 local accounts; replaces Supabase auth.users. A local install has one row.';
insert into public.app_users (id) values ('00000000-0000-4000-8000-000000000001');

-- ==== 202610050001_supabase_foundation.sql ====

-- Foundation-only connectivity check. It creates no persisted user records.
CREATE OR REPLACE FUNCTION public.verify_database_access()
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT true;
$$;

-- The function is reachable through PostgREST's public schema, but executable
-- only with the server-side service role credential used by the dev check.
REVOKE ALL ON FUNCTION public.verify_database_access() FROM PUBLIC;

-- ==== 202610050002_question_attempts.sql ====

CREATE TABLE public.question_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL CHECK (owner_id ~ '^[a-f0-9]{64}$'),
  paper_id text NOT NULL CHECK (length(paper_id) BETWEEN 1 AND 128),
  paper_filename text NOT NULL CHECK (length(paper_filename) BETWEEN 1 AND 255),
  section_id text NOT NULL CHECK (length(section_id) BETWEEN 1 AND 120),
  section_title text NOT NULL CHECK (length(section_title) BETWEEN 1 AND 200),
  section_order integer NOT NULL CHECK (section_order > 0),
  question text NOT NULL CHECK (length(question) BETWEEN 12 AND 800),
  answer text NOT NULL CHECK (length(answer) BETWEEN 1 AND 20000),
  grade jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX question_attempts_owner_created_idx
  ON public.question_attempts (owner_id, created_at DESC);

-- ==== 202610200001_account_owned_attempts.sql ====

-- Preserve existing browser-profile rows until their capability holder explicitly claims them.
ALTER TABLE public.question_attempts
  ALTER COLUMN owner_id DROP NOT NULL,
  ADD COLUMN owner_user_id uuid references public.app_users(id) ON DELETE CASCADE,
  ADD CONSTRAINT question_attempts_exactly_one_owner
    CHECK ((owner_id IS NOT NULL) <> (owner_user_id IS NOT NULL));

CREATE INDEX question_attempts_user_created_idx
  ON public.question_attempts (owner_user_id, created_at DESC)
  WHERE owner_user_id IS NOT NULL;

-- ==== 202610210001_ai_usage_limits.sql ====

-- One short transaction reserves each outbound Gemini call, including retries.
-- Only the server-side service role may inspect counters or execute this RPC.
CREATE TABLE public.ai_usage_windows (
  owner_id uuid NOT NULL,
  window_kind text NOT NULL CHECK (window_kind IN ('account_minute', 'account_day', 'project_minute', 'project_day')),
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (owner_id, window_kind, window_start)
);

CREATE FUNCTION public.reserve_ai_usage(
  p_user_id uuid,
  p_account_minute_limit integer,
  p_account_day_limit integer,
  p_project_minute_limit integer,
  p_project_day_limit integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  minute_start timestamptz := date_trunc('minute', now());
  day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') AT TIME ZONE 'America/Los_Angeles';
  next_day timestamptz := (date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') + interval '1 day') AT TIME ZONE 'America/Los_Angeles';
  project_owner constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF p_user_id IS NULL OR p_user_id = project_owner
     OR p_account_minute_limit IS NULL OR p_account_day_limit IS NULL
     OR p_project_minute_limit IS NULL OR p_project_day_limit IS NULL
     OR p_account_minute_limit NOT BETWEEN 1 AND 10000
     OR p_account_day_limit NOT BETWEEN 1 AND 1000000
     OR p_project_minute_limit NOT BETWEEN 1 AND 10000
     OR p_project_day_limit NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'Invalid AI usage reservation' USING ERRCODE = '22023';
  END IF;

  -- The minute lock serializes the checks and increments across every function
  -- instance. It is transaction-scoped and released before calling Gemini.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_usage:' || minute_start::text, 0));

  IF COALESCE((SELECT request_count FROM public.ai_usage_windows
               WHERE owner_id = project_owner AND window_kind = 'project_day' AND window_start = day_start), 0)
     >= p_project_day_limit
     OR COALESCE((SELECT request_count FROM public.ai_usage_windows
               WHERE owner_id = p_user_id AND window_kind = 'account_day' AND window_start = day_start), 0)
     >= p_account_day_limit THEN
    RETURN GREATEST(1, CEIL(EXTRACT(EPOCH FROM next_day - now()))::integer);
  END IF;

  IF COALESCE((SELECT request_count FROM public.ai_usage_windows
               WHERE owner_id = project_owner AND window_kind = 'project_minute' AND window_start = minute_start), 0)
     >= p_project_minute_limit
     OR COALESCE((SELECT request_count FROM public.ai_usage_windows
                  WHERE owner_id = p_user_id AND window_kind = 'account_minute' AND window_start = minute_start), 0)
        >= p_account_minute_limit THEN
    RETURN GREATEST(1, CEIL(EXTRACT(EPOCH FROM minute_start + interval '1 minute' - now()))::integer);
  END IF;

  INSERT INTO public.ai_usage_windows (owner_id, window_kind, window_start, request_count)
  VALUES (project_owner, 'project_minute', minute_start, 1),
         (project_owner, 'project_day', day_start, 1),
         (p_user_id, 'account_minute', minute_start, 1),
         (p_user_id, 'account_day', day_start, 1)
  ON CONFLICT (owner_id, window_kind, window_start)
  DO UPDATE SET request_count = public.ai_usage_windows.request_count + 1;

  RETURN 0;
END;
$$;

-- ==== 202610210002_attempt_retention_and_deletion.sql ====

-- Nothing remains: this migration held only row level security, role grants and a pg_cron job that deleted
-- attempts after 90 days. Whether a local install keeps any retention is decided in T0141.

-- ==== 20261028194655_saved_paper_workspaces.sql ====

-- Account-private paper sources and resumable work. Browser roles have no direct
-- table access: authenticated server routes verify identity and filter both keys.
create table public.paper_workspaces (
  user_id uuid not null references public.app_users(id) on delete cascade,
  id text not null check (id ~ '^[a-f0-9]{64}$'),
  filename text not null check (char_length(filename) between 1 and 255),
  extracted_text text not null check (char_length(extracted_text) between 1 and 1000000),
  sections jsonb not null check (jsonb_typeof(sections) = 'array' and jsonb_array_length(sections) between 1 and 1000),
  parser_version text not null,
  progress jsonb not null default '{"sectionId":null,"pdfPage":1,"sections":{}}'::jsonb check (jsonb_typeof(progress) = 'object'),
  revision bigint not null default 0 check (revision >= 0),
  pdf_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint paper_pdf_path_owned check (pdf_path is null or pdf_path = user_id::text || '/' || id || '/original.pdf')
);

-- The composite primary key covers owner filtering, lookup, and cursor pagination.
comment on table public.paper_workspaces is 'T0024 private saved paper text, deterministic sections, reading progress and opt-in PDF reference; server-role access only.';

-- ==== 20261028194754_saved_generation_versions.sql ====

-- Generated output is private to an account and immutable once ready. A pending
-- row is a durable lease, not an in-process lock. No provider call occurs in SQL.
CREATE TABLE public.paper_generation_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  paper_id text NOT NULL,
  section_id text NOT NULL CHECK (length(section_id) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('guide', 'questions')),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  request_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 160),
  prompt_version text NOT NULL CHECK (length(prompt_version) BETWEEN 1 AND 80),
  schema_version text NOT NULL CHECK (length(schema_version) BETWEEN 1 AND 80),
  status text NOT NULL CHECK (status IN ('pending', 'ready', 'failed', 'interrupted')),
  lease_token uuid NOT NULL DEFAULT gen_random_uuid(),
  lease_expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
  content jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (user_id, paper_id) REFERENCES public.paper_workspaces(user_id, id) ON DELETE CASCADE,
  UNIQUE (user_id, request_id),
  UNIQUE (user_id, paper_id, section_id, kind, version),
  CHECK ((status = 'ready' AND content IS NOT NULL AND completed_at IS NOT NULL)
      OR (status <> 'ready' AND content IS NULL AND completed_at IS NULL))
);

CREATE UNIQUE INDEX paper_generation_one_pending_idx
  ON public.paper_generation_versions (user_id, paper_id, section_id, kind)
  WHERE status = 'pending';
CREATE INDEX paper_generation_cache_lookup_idx
  ON public.paper_generation_versions (user_id, paper_id, section_id, kind, fingerprint, version DESC)
  WHERE status = 'ready';

CREATE FUNCTION public.claim_paper_generation(
  p_user_id uuid, p_paper_id text, p_section_id text, p_kind text,
  p_fingerprint text, p_request_id uuid, p_regenerate boolean,
  p_model text, p_prompt_version text, p_schema_version text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  existing public.paper_generation_versions%ROWTYPE;
  active public.paper_generation_versions%ROWTYPE;
  next_version integer;
BEGIN
  -- Serialize only this account/section/kind, and only for this short transaction.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_user_id::text || ':' || p_paper_id || ':' || p_section_id || ':' || p_kind, 0));
  IF NOT EXISTS (SELECT 1 FROM public.paper_workspaces WHERE user_id = p_user_id AND id = p_paper_id) THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;

  SELECT * INTO existing FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND request_id = p_request_id;
  IF FOUND THEN
    IF existing.paper_id <> p_paper_id OR existing.section_id <> p_section_id
        OR existing.kind <> p_kind OR existing.fingerprint <> p_fingerprint THEN
      RETURN jsonb_build_object('status', 'mismatch');
    END IF;
    IF existing.status = 'ready' THEN
      RETURN jsonb_build_object('status', 'ready', 'row', to_jsonb(existing));
    END IF;
    IF existing.status = 'pending' AND existing.lease_expires_at > now() THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    IF existing.status = 'pending' THEN
      UPDATE public.paper_generation_versions SET status = 'interrupted' WHERE id = existing.id;
      RETURN jsonb_build_object('status', 'interrupted');
    END IF;
    RETURN jsonb_build_object('status', existing.status);
  END IF;

  IF NOT p_regenerate THEN
    SELECT * INTO existing FROM public.paper_generation_versions
      WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id
        AND kind = p_kind AND fingerprint = p_fingerprint AND status = 'ready'
      ORDER BY version DESC LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('status', 'ready', 'row', to_jsonb(existing)); END IF;
  END IF;

  SELECT * INTO active FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id
      AND kind = p_kind AND status = 'pending';
  IF FOUND THEN
    IF active.lease_expires_at > now() THEN RETURN jsonb_build_object('status', 'busy'); END IF;
    UPDATE public.paper_generation_versions SET status = 'interrupted' WHERE id = active.id;
    IF NOT p_regenerate THEN RETURN jsonb_build_object('status', 'interrupted'); END IF;
  END IF;

  -- A lost process might already have incurred provider cost. Do not silently
  -- repeat it on an ordinary reload; require an explicit new-version request.
  IF NOT p_regenerate AND EXISTS (
    SELECT 1 FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id
      AND kind = p_kind AND fingerprint = p_fingerprint AND status = 'interrupted'
  ) THEN RETURN jsonb_build_object('status', 'interrupted'); END IF;

  SELECT COALESCE(MAX(version), 0) + 1 INTO next_version
    FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id AND kind = p_kind;
  INSERT INTO public.paper_generation_versions (
    user_id, paper_id, section_id, kind, fingerprint, request_id, version,
    model, prompt_version, schema_version, status
  ) VALUES (
    p_user_id, p_paper_id, p_section_id, p_kind, p_fingerprint, p_request_id, next_version,
    p_model, p_prompt_version, p_schema_version, 'pending'
  ) RETURNING * INTO existing;
  RETURN jsonb_build_object('status', 'claimed', 'artifactId', existing.id, 'leaseToken', existing.lease_token);
END;
$$;

CREATE FUNCTION public.complete_paper_generation(p_user_id uuid, p_id uuid, p_lease_token uuid, p_content jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE saved public.paper_generation_versions%ROWTYPE;
BEGIN
  SELECT * INTO saved FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND id = p_id AND lease_token = p_lease_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Generation was not found'; END IF;
  IF saved.status = 'ready' THEN
    IF saved.content <> p_content THEN RAISE EXCEPTION 'Generation is immutable'; END IF;
    RETURN to_jsonb(saved);
  END IF;
  IF saved.status NOT IN ('pending', 'interrupted') OR p_content IS NULL
      OR jsonb_typeof(p_content) <> 'object' THEN RAISE EXCEPTION 'Generation cannot be completed'; END IF;
  UPDATE public.paper_generation_versions SET status = 'ready', content = p_content, completed_at = now()
    WHERE id = saved.id RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END;
$$;

CREATE FUNCTION public.fail_paper_generation(p_user_id uuid, p_id uuid, p_lease_token uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  UPDATE public.paper_generation_versions SET status = 'failed'
    WHERE user_id = p_user_id AND id = p_id AND lease_token = p_lease_token AND status = 'pending';
$$;

-- ==== 20261105023113_arxiv_paper_ingestion.sql ====

-- Preserve provenance on private workspaces without changing existing paper IDs.
alter table public.paper_workspaces add column paper_metadata jsonb
  check (paper_metadata is null or (jsonb_typeof(paper_metadata) = 'object' and octet_length(paper_metadata::text) <= 2000000));

-- One global network lease for every instance sharing this database.
-- It expires after a crash; HTTP operations have a shorter 15-second deadline.
create table public.arxiv_request_gate (
  id boolean primary key default true check (id),
  token uuid,
  available_at timestamptz not null default '-infinity'
);
insert into public.arxiv_request_gate(id) values (true);

create function public.acquire_arxiv_request(p_token uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.arxiv_request_gate
    set token = p_token, available_at = clock_timestamp() + interval '30 seconds'
    where id = true and available_at <= clock_timestamp();
  return found;
end;
$$;

create function public.release_arxiv_request(p_token uuid, p_pause_ms integer) returns void
language sql security invoker set search_path = '' as $$
  update public.arxiv_request_gate
    set token = null, available_at = clock_timestamp() + greatest(3000, least(p_pause_ms, 604800000)) * interval '1 millisecond'
    where id = true and token = p_token;
$$;

-- ==== 20261105160000_paper_folders.sql ====

-- Account-private folders that group saved papers like a file system. As with paper_workspaces, browser roles
-- have no direct table access: authenticated server routes verify identity and filter by user_id.

create table public.paper_folders (
  user_id uuid not null references public.app_users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  -- A folder can only nest inside a folder owned by the same account; deleting a folder deletes its subfolders.
  foreign key (user_id, parent_id) references public.paper_folders(user_id, id) on delete cascade,
  constraint paper_folders_not_own_parent check (parent_id is null or parent_id <> id)
);

create index paper_folders_parent_idx on public.paper_folders (user_id, parent_id);

-- Each saved paper sits in at most one folder; no row means the paper is unfiled. Deleting a folder or a paper
-- removes only the placement, never the other side.
create table public.paper_folder_items (
  user_id uuid not null,
  paper_id text not null,
  folder_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, paper_id),
  foreign key (user_id, paper_id) references public.paper_workspaces(user_id, id) on delete cascade,
  foreign key (user_id, folder_id) references public.paper_folders(user_id, id) on delete cascade
);

create index paper_folder_items_folder_idx on public.paper_folder_items (user_id, folder_id);

comment on table public.paper_folders is 'Private nested folders for organizing saved papers; server-role access only.';
comment on table public.paper_folder_items is 'Which folder (if any) each saved paper is filed in; server-role access only.';

-- ==== 20261106120000_content_flags.sql ====

-- T0031: learners flag AI-generated items they find wrong or confusing. A flag points at its item by a stable reference
-- and never copies paper text or answers. As with paper_workspaces, browser roles have no direct table access:
-- authenticated server routes verify identity and filter by user_id. The owner reviews rows in the Supabase dashboard.

create table public.content_flags (
  user_id uuid not null references public.app_users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  paper_id text not null,
  section_id text not null check (char_length(section_id) between 1 and 120),
  item_kind text not null check (item_kind in ('lesson_term', 'lesson_question', 'checkpoint_question', 'grading_feedback', 'reader_answer')),
  -- lesson_term, lesson_question: paper_generation_versions.id of the lesson (kind 'guide');
  -- checkpoint_question: paper_generation_versions.id of the checkpoint (kind 'questions');
  -- grading_feedback: question_attempts.id; reader_answer: the saved reader-question entry id in paper_workspaces.progress.
  source_id uuid not null,
  -- Position of the item inside its generation version (lesson terms count essential terms first, then extra terms).
  -- Kinds whose source_id already names a single item use 0.
  item_index smallint not null check (item_index between 0 and 19),
  reason text not null check (reason in ('wrong', 'confusing')),
  note text check (note is null or char_length(note) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  -- One editable flag per user per item.
  constraint content_flags_one_per_item unique (user_id, item_kind, source_id, item_index),
  constraint content_flags_single_item_index check (item_kind in ('lesson_term', 'lesson_question', 'checkpoint_question') or item_index = 0),
  -- A flag belongs to one of the account's own saved papers; deleting the paper deletes its flags.
  foreign key (user_id, paper_id) references public.paper_workspaces(user_id, id) on delete cascade
);

create index content_flags_section_idx on public.content_flags (user_id, paper_id, section_id);

comment on table public.content_flags is 'T0031 learner flags on wrong or confusing AI content (reference, reason, optional note; no paper text or answers); server-role access only.';

-- ==== 20261117120000_research_paper_tables.sql ====

-- T0042 (Milestone 16, plan §9.1, §9.3–9.6): shared arXiv paper identity, each user's private library, and the
-- private bucket for downloaded sources.
--
-- papers, paper_versions and source_files are shared and public-derived: they are keyed by arXiv ID, version and
-- file hash and hold no user identifiers, so two users who import the same version share these rows. library_items
-- is private: it records which account has which version and is the only authorization source for research reads
-- (§8.6). As with every other table, browser roles have no direct access; server routes use the service role,
-- verify the account and filter by user_id. Shared rows are not deleted when a user is deleted (§9.4).
--
-- The get-or-create functions assume READ COMMITTED (the Supabase Data API default): INSERT ... ON CONFLICT DO
-- NOTHING waits for a concurrent inserter, and the next statement's fresh snapshot then sees its committed row.

create table public.papers (
  id uuid primary key default gen_random_uuid(),
  -- Same pattern as ArxivIdSchema in src/lib/research/contracts.ts: new style 2401.12345, old style hep-th/9901001.
  arxiv_id text not null check (arxiv_id ~ '^(\d{4}\.\d{4,5}|[a-z][a-z.-]*(\.[A-Z]{2})?/\d{7})$'),
  latest_known_version integer check (latest_known_version > 0),
  metadata_checked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint papers_arxiv_id_key unique (arxiv_id)
);

create table public.paper_versions (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers(id),
  version integer not null check (version > 0),
  title text not null check (char_length(title) between 1 and 1000),
  authors jsonb not null check (jsonb_typeof(authors) = 'array' and octet_length(authors::text) <= 1000000),
  abstract text not null check (char_length(abstract) <= 20000),
  categories text[] not null default '{}' check (cardinality(categories) <= 100),
  license_url text check (license_url is null or char_length(license_url) between 1 and 500),
  submitted_at timestamptz,
  metadata jsonb not null check (jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 1000000),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed', 'unavailable')),
  -- Foreign keys are added by the migrations that create document_builds and index_versions.
  active_build_id uuid,
  active_index_version_id uuid,
  created_at timestamptz not null default now(),
  -- A version's metadata is immutable once stored; a new arXiv version is a new row (§5.2).
  constraint paper_versions_paper_version_key unique (paper_id, version),
  -- Lets library_items prove that its paper_id is the version's paper.
  constraint paper_versions_id_paper_key unique (id, paper_id)
);

create table public.source_files (
  id uuid primary key default gen_random_uuid(),
  paper_version_id uuid not null references public.paper_versions(id),
  kind text not null check (kind in ('pdf', 'html', 'eprint')),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size integer not null check (byte_size between 1 and 52428800),
  -- Content-addressed object name in bucket paper-sources: sha256/<first two hex>/<sha256>.<ext>.
  storage_path text not null check (
    char_length(storage_path) <= 100
    and storage_path ~ '^sha256/[a-f0-9]{2}/[a-f0-9]{64}\.[a-z0-9]+(\.[a-z0-9]+)?$'
    and starts_with(storage_path, 'sha256/' || left(sha256, 2) || '/' || sha256 || '.')
  ),
  fetched_url text not null check (char_length(fetched_url) <= 2000 and fetched_url ~ '^https://'),
  fetched_at timestamptz not null default now(),
  constraint source_files_version_kind_key unique (paper_version_id, kind)
);
-- Storage objects are shared by hash; a maintenance task deletes one only when no row references it (§9.4).
create index source_files_sha_idx on public.source_files (sha256);

create table public.library_items (
  user_id uuid not null references public.app_users(id) on delete cascade,
  paper_version_id uuid not null,
  paper_id uuid not null references public.papers(id),
  -- The existing paper_workspaces.id when the learning flow is linked (Phase 2); deleting that paper keeps this row.
  workspace_id text,
  added_at timestamptz not null default now(),
  last_opened_at timestamptz,
  constraint library_items_pkey primary key (user_id, paper_version_id),
  constraint library_items_version_fkey foreign key (paper_version_id, paper_id) references public.paper_versions(id, paper_id),
  constraint library_items_workspace_fkey foreign key (user_id, workspace_id)
    references public.paper_workspaces(user_id, id) on delete set null (workspace_id)
);
-- Serves list_library's newest-first keyset pages.
create index library_items_added_idx on public.library_items (user_id, added_at desc, paper_version_id desc);

comment on table public.papers is 'T0042 shared arXiv paper identity (no user data); server-role access only.';
comment on table public.paper_versions is 'T0042 shared, immutable metadata per arXiv version (no user data); server-role access only.';
comment on table public.source_files is 'T0042 shared downloaded sources per version, content-addressed in bucket paper-sources; server-role access only.';
comment on table public.library_items is 'T0042 private: which account has which paper version; the authorization source for research reads; server-role access only.';

-- Returns the paper's ID, creating the row on first use. Concurrent callers converge on one row.
create function public.get_or_create_paper(p_arxiv_id text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
begin
  insert into public.papers (arxiv_id) values (p_arxiv_id)
    on conflict on constraint papers_arxiv_id_key do nothing
    returning id into v_id;
  if v_id is null then
    select p.id into strict v_id from public.papers p where p.arxiv_id = p_arxiv_id;
  end if;
  return v_id;
end;
$$;

-- Returns the stored version, creating the paper and the version on first use. The first writer's metadata wins;
-- later calls return the stored row unchanged (created = false). Concurrent callers converge on one row.
create function public.get_or_create_paper_version(
  p_arxiv_id text, p_version integer, p_title text, p_authors jsonb, p_abstract text, p_categories text[],
  p_license_url text, p_submitted_at timestamptz, p_metadata jsonb
) returns table (
  id uuid, paper_id uuid, arxiv_id text, version integer, title text, status text,
  has_pdf boolean, active_index_version_id uuid, created boolean
)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_paper_id uuid := public.get_or_create_paper(p_arxiv_id);
  v_created_id uuid;
begin
  insert into public.paper_versions (paper_id, version, title, authors, abstract, categories, license_url, submitted_at, metadata)
    values (v_paper_id, p_version, p_title, p_authors, p_abstract, coalesce(p_categories, '{}'), p_license_url, p_submitted_at, p_metadata)
    on conflict on constraint paper_versions_paper_version_key do nothing
    returning paper_versions.id into v_created_id;
  return query
    select pv.id, pv.paper_id, p.arxiv_id, pv.version, pv.title, pv.status,
      exists (select 1 from public.source_files sf where sf.paper_version_id = pv.id and sf.kind = 'pdf'),
      pv.active_index_version_id, v_created_id is not null
    from public.paper_versions pv
    join public.papers p on p.id = pv.paper_id
    where pv.paper_id = v_paper_id and pv.version = p_version;
end;
$$;

-- Adds a version to the account's library; adding it again returns the existing item (created = false). Returns no
-- row when the version does not exist.
create function public.add_library_item(p_user_id uuid, p_paper_version_id uuid)
returns table (paper_version_id uuid, added_at timestamptz, created boolean)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_added_at timestamptz;
begin
  insert into public.library_items (user_id, paper_version_id, paper_id)
    select p_user_id, pv.id, pv.paper_id from public.paper_versions pv where pv.id = p_paper_version_id
    on conflict on constraint library_items_pkey do nothing
    returning library_items.added_at into v_added_at;
  if v_added_at is not null then
    return query select p_paper_version_id, v_added_at, true;
  else
    return query
      select li.paper_version_id, li.added_at, false
      from public.library_items li
      where li.user_id = p_user_id and li.paper_version_id = p_paper_version_id;
  end if;
end;
$$;

-- One newest-first page of the account's library. The cursor is the last row's (added_at, paper_version_id).
create function public.list_library(
  p_user_id uuid, p_limit integer, p_before_added_at timestamptz default null, p_before_paper_version_id uuid default null
) returns table (
  paper_version_id uuid, added_at timestamptz, last_opened_at timestamptz, workspace_id text, arxiv_id text,
  version integer, title text, status text, has_pdf boolean, active_index_version_id uuid
)
language sql stable security invoker set search_path = '' as $$
  select li.paper_version_id, li.added_at, li.last_opened_at, li.workspace_id, p.arxiv_id, pv.version, pv.title, pv.status,
    exists (select 1 from public.source_files sf where sf.paper_version_id = pv.id and sf.kind = 'pdf'),
    pv.active_index_version_id
  from public.library_items li
  join public.paper_versions pv on pv.id = li.paper_version_id
  join public.papers p on p.id = li.paper_id
  where li.user_id = p_user_id
    and (p_before_added_at is null or (li.added_at, li.paper_version_id) < (p_before_added_at, p_before_paper_version_id))
  order by li.added_at desc, li.paper_version_id desc
  limit least(greatest(p_limit, 1), 101);
$$;

-- §8.6: the only versions a research read may use are those in the caller's library. Versions that are missing, or
-- that belong only to other accounts, are simply absent from the result.
create function public.authorize_paper_scope(p_user_id uuid, p_paper_version_ids uuid[])
returns table (paper_version_id uuid, active_index_version_id uuid)
language sql stable security invoker set search_path = '' as $$
  select li.paper_version_id, pv.active_index_version_id
  from public.library_items li
  join public.paper_versions pv on pv.id = li.paper_version_id
  where li.user_id = p_user_id and li.paper_version_id = any (p_paper_version_ids);
$$;

-- ==== 20261117130000_ingestion_jobs.sql ====

-- T0043 (Milestone 16, plan §5.4, §9.2, §9.4–9.5, ADR-09): the Postgres job runner for paper ingestion.
--
-- ingestion_jobs is shared and holds no user identifiers: one active job per pipeline key does the work for every
-- account that asked for it. ingestion_job_requests is private: it records which accounts are waiting on a job, and
-- is the only way a user-facing route may find a job (§9.5). As with every other table, browser roles have no direct
-- access; server code uses the service role.
--
-- A job runs one step at a time under a lease. claim_ingestion_step sets a fresh random lease token (the fencing
-- token); complete_ingestion_step and fail_ingestion_step change the job only when that token still matches, so a
-- worker whose lease expired and was re-claimed cannot overwrite the new owner's state. A worker that crashes loses
-- the lease when lease_expires_at passes, and the next claim redoes that step only. attempts counts claims of the
-- current step; it resets when a step completes, and the job goes dead when the step's attempts reach max_attempts.
--
-- Status: queued = waiting for a worker (new, between steps, or backing off); running = a lease was taken (and has
-- not been released, so a running job whose lease expired is a stale lease); succeeded, failed and dead are final.
--
-- The functions assume READ COMMITTED (the Supabase Data API default), as the T0042 functions do.

create table public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers(id),
  -- Null until the resolve step knows the version.
  paper_version_id uuid,
  -- Null means the latest version at resolution time.
  requested_version integer check (requested_version > 0),
  -- '<arxiv_id>|v<N or latest>|doc-v1|chunk-v1|<space>' (§9.2); built by the submit route (T0044).
  pipeline_key text not null check (char_length(pipeline_key) between 1 and 300 and pipeline_key ~ '^[!-~]+$'),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead')),
  -- Same values as IngestionStepSchema in src/lib/research/contracts.ts.
  step text not null default 'resolve' check (step in (
    'resolve', 'download_pdf', 'download_html', 'store', 'build_pdf', 'build_html', 'align', 'chunk', 'embed', 'validate', 'publish'
  )),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  lease_token uuid,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  -- Same pattern as the API error codes in contracts.ts (UPPER_SNAKE).
  last_error_code text check (last_error_code is null or (char_length(last_error_code) <= 64 and last_error_code ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$')),
  -- {pdfStored, pages, elements, chunks, embedded, total} (§5.4); validated by the application before it is written.
  progress jsonb not null default '{}' check (jsonb_typeof(progress) = 'object' and octet_length(progress::text) <= 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ingestion_jobs_lease_pair check ((lease_token is null) = (lease_expires_at is null)),
  -- Only a running job holds a lease.
  constraint ingestion_jobs_lease_status check (lease_token is null or status = 'running'),
  -- A resolved version must belong to the job's paper.
  constraint ingestion_jobs_version_fkey foreign key (paper_version_id, paper_id) references public.paper_versions(id, paper_id)
);
-- Duplicate submissions converge on one active job (§5.2).
create unique index ingestion_jobs_active_key on public.ingestion_jobs (pipeline_key) where status in ('queued', 'running');
-- Serves the sweep's due-job scan.
create index ingestion_jobs_due_idx on public.ingestion_jobs (next_attempt_at) where status in ('queued', 'running');

create table public.ingestion_job_requests (
  job_id uuid not null references public.ingestion_jobs(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint ingestion_job_requests_pkey primary key (job_id, user_id)
);
-- Serves per-account lookups and the cascade from auth.users.
create index ingestion_job_requests_user_idx on public.ingestion_job_requests (user_id, created_at desc);

comment on table public.ingestion_jobs is 'T0043 shared ingestion jobs with leased, fenced steps (no user data); server-role access only.';
comment on table public.ingestion_job_requests is 'T0043 private: which accounts are waiting on a shared ingestion job; server-role access only.';

-- Returns the active job for the pipeline key, creating it on first use, and attaches the account to it privately.
-- Concurrent callers converge on one active job (created = true for exactly one of them). Attaching again is a no-op.
create function public.enqueue_ingestion_job(
  p_user_id uuid, p_paper_id uuid, p_pipeline_key text, p_requested_version integer default null,
  p_paper_version_id uuid default null, p_first_step text default 'resolve'
) returns table (job_id uuid, status text, step text, created boolean)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_job_id uuid;
  v_created boolean := false;
begin
  -- The loop covers an active job that finishes between our insert and our select; then a new job is created.
  for i in 1..3 loop
    insert into public.ingestion_jobs (paper_id, paper_version_id, requested_version, pipeline_key, step)
      values (p_paper_id, p_paper_version_id, p_requested_version, p_pipeline_key, p_first_step)
      on conflict (pipeline_key) where status in ('queued', 'running') do nothing
      returning id into v_job_id;
    if v_job_id is not null then
      v_created := true;
      exit;
    end if;
    select j.id into v_job_id from public.ingestion_jobs j
      where j.pipeline_key = p_pipeline_key and j.status in ('queued', 'running');
    exit when v_job_id is not null;
  end loop;
  if v_job_id is null then
    raise exception 'enqueue_ingestion_job: no active job for the pipeline key after 3 tries';
  end if;
  insert into public.ingestion_job_requests (job_id, user_id) values (v_job_id, p_user_id)
    on conflict on constraint ingestion_job_requests_pkey do nothing;
  return query select j.id, j.status, j.step, v_created from public.ingestion_jobs j where j.id = v_job_id;
end;
$$;

-- Takes the lease on the job's current step when the job is active, due and unleased (or its lease has expired),
-- and the step is one the caller can run. Returns the claimed job, or no row. Exactly one concurrent claimer wins:
-- the row is locked with skip locked, and the lease condition is checked on the locked row.
-- A stale lease whose step already used every attempt (the last worker crashed) makes the job dead instead.
create function public.claim_ingestion_step(p_job_id uuid, p_token uuid, p_lease_seconds integer, p_steps text[])
returns setof public.ingestion_jobs
language plpgsql security invoker set search_path = '' as $$
declare
  v_job public.ingestion_jobs;
begin
  if p_token is null or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'claim_ingestion_step: a token and a lease of 30 to 900 seconds are required';
  end if;
  select * into v_job from public.ingestion_jobs j
    where j.id = p_job_id
      and j.status in ('queued', 'running')
      and j.next_attempt_at <= now()
      and (j.lease_expires_at is null or j.lease_expires_at < now())
    for no key update skip locked;
  if not found then
    return;
  end if;
  if v_job.attempts >= v_job.max_attempts then
    update public.ingestion_jobs j
      set status = 'dead', lease_token = null, lease_expires_at = null, last_error_code = 'LEASE_EXPIRED', updated_at = now()
      where j.id = p_job_id;
    return;
  end if;
  if not (v_job.step = any (coalesce(p_steps, '{}'))) then
    return;
  end if;
  return query
    update public.ingestion_jobs j
      set status = 'running', lease_token = p_token, lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = j.attempts + 1, updated_at = now()
      where j.id = p_job_id
      returning j.*;
end;
$$;

-- Finishes the leased step when the token still matches (fencing). p_next_step = null means the pipeline is done
-- (succeeded); otherwise the job moves to that step, due now, with its attempts reset. Progress keys are merged into
-- the stored progress. p_paper_version_id, when given, records the resolved version. Returns no row for a stale token.
create function public.complete_ingestion_step(
  p_job_id uuid, p_token uuid, p_next_step text, p_progress jsonb default '{}', p_paper_version_id uuid default null
) returns setof public.ingestion_jobs
language sql security invoker set search_path = '' as $$
  update public.ingestion_jobs j
    set status = case when p_next_step is null then 'succeeded' else 'queued' end,
      step = coalesce(p_next_step, j.step),
      attempts = 0, lease_token = null, lease_expires_at = null, next_attempt_at = now(), last_error_code = null,
      progress = j.progress || coalesce(p_progress, '{}'),
      paper_version_id = coalesce(p_paper_version_id, j.paper_version_id),
      updated_at = now()
    where j.id = p_job_id and j.status = 'running' and j.lease_token = p_token
    returning j.*;
$$;

-- Records a failed attempt of the leased step when the token still matches (fencing). p_outcome:
--   retry  — back off for least(2^attempts × 30 s, 1 h), or until p_retry_at (capped at 1 day) when that is later,
--            for example a Retry-After header; dead once the step has used max_attempts;
--   failed — final, a known permanent condition (for example NOT_FOUND);
--   dead   — final, a bug or poison input.
-- Returns no row for a stale token.
create function public.fail_ingestion_step(
  p_job_id uuid, p_token uuid, p_outcome text, p_error_code text, p_retry_at timestamptz default null
) returns setof public.ingestion_jobs
language plpgsql security invoker set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('retry', 'failed', 'dead') then
    raise exception 'fail_ingestion_step: outcome must be retry, failed or dead';
  end if;
  return query
    update public.ingestion_jobs j
      set status = case
          when p_outcome = 'retry' and j.attempts < j.max_attempts then 'queued'
          when p_outcome = 'failed' then 'failed'
          else 'dead'
        end,
        next_attempt_at = case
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

-- §9.5: a job as one account may see it. Returns no row unless the account is attached to the job.
create function public.get_ingestion_job_for_user(p_user_id uuid, p_job_id uuid)
returns setof public.ingestion_jobs
language sql stable security invoker set search_path = '' as $$
  select j.* from public.ingestion_jobs j
  join public.ingestion_job_requests r on r.job_id = j.id
  where r.user_id = p_user_id and j.id = p_job_id;
$$;

-- The sweep's work list: active jobs that are due and unleased, or whose lease expired, oldest due first.
create function public.list_due_ingestion_jobs(p_limit integer)
returns table (job_id uuid, step text, attempts integer, stale_lease boolean)
language sql stable security invoker set search_path = '' as $$
  select j.id, j.step, j.attempts, j.lease_expires_at is not null
  from public.ingestion_jobs j
  where j.status in ('queued', 'running')
    and j.next_attempt_at <= now()
    and (j.lease_expires_at is null or j.lease_expires_at < now())
  order by j.next_attempt_at, j.id
  limit least(greatest(p_limit, 1), 100);
$$;

-- ==== 20261118120000_document_builds.sql ====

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

-- ==== 20261118130000_chunk_sets.sql ====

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

-- ==== 20261118140000_embeddings_index.sql ====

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

-- ==== 20261118150000_hybrid_search.sql ====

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

-- ==== 20261118160000_research_conversations.sql ====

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
  user_id uuid not null references public.app_users(id) on delete cascade,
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

-- ==== 20261202120000_paper_workspaces_recent_order.sql ====

-- T0128: the paper library lists a user's papers most recently updated first, 20 per page, with a keyset cursor over
-- (updated_at, id). This index serves that order and the cursor's range condition.
create index if not exists paper_workspaces_user_recent_idx
  on public.paper_workspaces (user_id, updated_at desc, id desc);

-- ==== 20261202130000_lesson_figure_store.sql ====

-- T0129: a paper's arXiv figures are fetched once and reused by every later lesson, for any section and any user.
-- Lessons used to download the arXiv HTML (up to 10 MB) and each figure image again through the shared arXiv gate,
-- which spaces requests at least 3 s apart across all users. Only public arXiv content is kept here, keyed by the
-- versioned arXiv id; nothing belongs to a user. Server-role access only, like every other table.

create table public.lesson_figure_papers (
  versioned_id text primary key check (versioned_id ~ '^[0-9A-Za-z./-]{1,64}v[0-9]{1,4}$'),
  -- The figures extracted from the paper's arXiv HTML (lesson-figures.ts ArxivFigure[]), possibly empty.
  figures jsonb not null check (jsonb_typeof(figures) = 'array' and octet_length(figures::text) <= 1048576),
  created_at timestamptz not null default now()
);

create table public.lesson_figure_images (
  versioned_id text not null references public.lesson_figure_papers(versioned_id) on delete cascade,
  figure_id text not null check (char_length(figure_id) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  -- Base64 of the image, as the lesson request sends it. At most 3 MiB decoded (MAX_IMAGE_BYTES).
  base64 text not null check (char_length(base64) <= 4194304),
  byte_length integer not null check (byte_length between 1 and 3145728),
  created_at timestamptz not null default now(),
  primary key (versioned_id, figure_id)
);

comment on table public.lesson_figure_papers is 'T0129 figures extracted from a paper''s arXiv HTML, shared by every lesson of that paper version; server-role access only.';
comment on table public.lesson_figure_images is 'T0129 downloaded arXiv figure images (base64), so later lessons make no arXiv request; server-role access only.';

-- ==== 20261202140000_growth_foreign_key_indexes.sql ====

-- T0132: covering indexes for the foreign keys on tables that grow with use, as the Supabase performance advisor lists
-- them (unindexed_foreign_keys). Each index starts with the constraint's columns in its order, so the parent's deletes and
-- the lookups that filter by them use an index. Today's tables are small; these keep them fast as they grow.

-- ingestion_jobs_version_fkey (paper_version_id, paper_id): also serves the active-job lookup by paper version.
create index if not exists ingestion_jobs_version_idx on public.ingestion_jobs (paper_version_id, paper_id);

-- messages_conversation_fkey (conversation_id, user_id) ON DELETE CASCADE: a conversation's deletion removes its messages.
create index if not exists messages_conversation_user_idx on public.messages (conversation_id, user_id);

-- library_items_paper_id_fkey (paper_id).
create index if not exists library_items_paper_idx on public.library_items (paper_id);

-- message_citations_paper_version_id_fkey (paper_version_id).
create index if not exists message_citations_paper_version_idx on public.message_citations (paper_version_id);
