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
  user_id uuid not null references auth.users(id) on delete cascade,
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

alter table public.papers enable row level security;
alter table public.paper_versions enable row level security;
alter table public.source_files enable row level security;
alter table public.library_items enable row level security;
revoke all on public.papers from public, anon, authenticated;
revoke all on public.paper_versions from public, anon, authenticated;
revoke all on public.source_files from public, anon, authenticated;
revoke all on public.library_items from public, anon, authenticated;
grant select, insert, update, delete on public.papers to service_role;
grant select, insert, update, delete on public.paper_versions to service_role;
grant select, insert, update, delete on public.source_files to service_role;
grant select, insert, update, delete on public.library_items to service_role;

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

revoke all on function public.get_or_create_paper(text) from public, anon, authenticated;
revoke all on function public.get_or_create_paper_version(text, integer, text, jsonb, text, text[], text, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.add_library_item(uuid, uuid) from public, anon, authenticated;
revoke all on function public.list_library(uuid, integer, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.authorize_paper_scope(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.get_or_create_paper(text) to service_role;
grant execute on function public.get_or_create_paper_version(text, integer, text, jsonb, text, text[], text, timestamptz, jsonb) to service_role;
grant execute on function public.add_library_item(uuid, uuid) to service_role;
grant execute on function public.list_library(uuid, integer, timestamptz, uuid) to service_role;
grant execute on function public.authorize_paper_scope(uuid, uuid[]) to service_role;

-- Private, content-addressed sources (§5.3). Stored copies reach a browser only through short-lived signed URLs
-- created by the server after a library check, and only when the version's license allows it (G1).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('paper-sources', 'paper-sources', false, 52428800, array['application/pdf', 'text/html'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Restrictive, so no broad storage policy added later can expose these objects to browser roles.
create policy paper_sources_server_access_only on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'paper-sources')
with check (bucket_id <> 'paper-sources');
