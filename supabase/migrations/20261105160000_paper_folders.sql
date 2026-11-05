-- Account-private folders that group saved papers like a file system. As with paper_workspaces, browser roles
-- have no direct table access: authenticated server routes verify identity and filter by user_id.

create table public.paper_folders (
  user_id uuid not null references auth.users(id) on delete cascade,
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

alter table public.paper_folders enable row level security;
alter table public.paper_folder_items enable row level security;
revoke all on public.paper_folders from public, anon, authenticated;
revoke all on public.paper_folder_items from public, anon, authenticated;
grant select, insert, update, delete on public.paper_folders to service_role;
grant select, insert, update, delete on public.paper_folder_items to service_role;

comment on table public.paper_folders is 'Private nested folders for organizing saved papers; server-role access only.';
comment on table public.paper_folder_items is 'Which folder (if any) each saved paper is filed in; server-role access only.';
