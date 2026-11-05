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
alter table public.arxiv_request_gate enable row level security;
revoke all on public.arxiv_request_gate from public, anon, authenticated;
grant select, update on public.arxiv_request_gate to service_role;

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
revoke all on function public.acquire_arxiv_request(uuid) from public, anon, authenticated;
revoke all on function public.release_arxiv_request(uuid, integer) from public, anon, authenticated;
grant execute on function public.acquire_arxiv_request(uuid) to service_role;
grant execute on function public.release_arxiv_request(uuid, integer) to service_role;
