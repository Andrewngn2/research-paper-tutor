-- Account-private paper sources and resumable work. Browser roles have no direct
-- table access: authenticated server routes verify identity and filter both keys.
create table public.paper_workspaces (
  user_id uuid not null references auth.users(id) on delete cascade,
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

alter table public.paper_workspaces enable row level security;
revoke all on public.paper_workspaces from public, anon, authenticated;
grant select, insert, update, delete on public.paper_workspaces to service_role;

-- The composite primary key covers owner filtering, lookup, and cursor pagination.
comment on table public.paper_workspaces is 'T0024 private saved paper text, deterministic sections, reading progress and opt-in PDF reference; server-role access only.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('paper-originals', 'paper-originals', false, 20971520, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Restrictive policies prevent unrelated broad policies from exposing originals.
-- Server-created signed URLs grant only short-lived access to the exact object.
create policy paper_originals_server_access_only on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'paper-originals')
with check (bucket_id <> 'paper-originals');
