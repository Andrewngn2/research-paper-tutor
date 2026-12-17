-- T0128: the paper library lists a user's papers most recently updated first, 20 per page, with a keyset cursor over
-- (updated_at, id). This index serves that order and the cursor's range condition.
create index if not exists paper_workspaces_user_recent_idx
  on public.paper_workspaces (user_id, updated_at desc, id desc);
