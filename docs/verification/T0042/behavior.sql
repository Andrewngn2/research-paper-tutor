-- T0042 behavior checks for a DISPOSABLE database only: it creates two test accounts, shared paper rows, storage
-- objects and a deliberately broad storage policy. Run as the database owner after the migration. Every check
-- prints "PASS <name>" or raises an exception that stops the script. Everything runs inside one transaction that
-- is rolled back at the end, so the database is left as the migration made it.
\set ON_ERROR_STOP 1
begin;

-- Fixed test identities.
insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'b@example.test');

-- 0. Control: the API roles would receive new public tables by default, so the migration's revokes matter.
create table public.t0042_default_privilege_probe (x int);
do $$ begin
  if not has_table_privilege('anon', 'public.t0042_default_privilege_probe', 'select') then
    raise exception 'FAIL default-privilege control: anon has no default grant, so the revoke checks prove nothing';
  end if;
  raise notice 'PASS default privileges grant new tables to anon (control)';
end $$;
drop table public.t0042_default_privilege_probe;

-- 1. Browser roles cannot read, write or call anything new.
do $$
declare
  r text; stmt text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach stmt in array array[
      'select count(*) from public.papers', 'select count(*) from public.paper_versions',
      'select count(*) from public.source_files', 'select count(*) from public.library_items',
      'insert into public.papers (arxiv_id) values (''2611.99999'')',
      'select public.get_or_create_paper(''2611.99999'')',
      'select * from public.authorize_paper_scope(''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'', array[]::uuid[])',
      'select * from public.list_library(''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'', 10)',
      'select * from public.add_library_item(''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'', gen_random_uuid())'
    ] loop
      begin
        execute format('set local role %I', r);
        execute stmt;
        reset role;
        raise exception 'FAIL % was allowed: %', r, stmt;
      exception when insufficient_privilege then
        reset role;
      end;
    end loop;
  end loop;
  raise notice 'PASS anon and authenticated are denied on all 4 tables and all 5 functions';
end $$;

-- 2. get-or-create converges and keeps the first writer's metadata.
do $$
declare
  first record; second record;
begin
  select * into first from public.get_or_create_paper_version('2611.00002', 1, 'First title', '["A. Author"]', 'Abstract.', array['cs.LG'], null, null, '{}');
  select * into second from public.get_or_create_paper_version('2611.00002', 1, 'Second title', '["B. Author"]', 'Other.', array['cs.CL'], null, null, '{}');
  if not first.created or second.created or first.id <> second.id or second.title <> 'First title' then
    raise exception 'FAIL get-or-create: first %, second %', first, second;
  end if;
  if public.get_or_create_paper('2611.00002') <> first.paper_id then raise exception 'FAIL get_or_create_paper returned a different paper'; end if;
  raise notice 'PASS get-or-create returns one version; the first metadata wins (created %, then %)', first.created, second.created;
end $$;

-- 3. Unique keys, the composite foreign key and the identifier/path checks reject bad rows.
do $$
declare
  p uuid := public.get_or_create_paper('2611.00002');
  other uuid := public.get_or_create_paper('2611.00003');
  v uuid := (select id from public.paper_versions where paper_id = p and version = 1);
  sha text := repeat('ab', 32);
begin
  begin insert into public.papers (arxiv_id) values ('2611.00002'); raise exception 'FAIL duplicate arxiv_id accepted';
  exception when unique_violation then null; end;
  begin insert into public.paper_versions (paper_id, version, title, authors, abstract, metadata) values (p, 1, 't', '[]', '', '{}');
    raise exception 'FAIL duplicate (paper, version) accepted';
  exception when unique_violation then null; end;
  begin insert into public.papers (arxiv_id) values ('2611.00002v1'); raise exception 'FAIL versioned arxiv_id accepted';
  exception when check_violation then null; end;
  begin insert into public.library_items (user_id, paper_version_id, paper_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', v, other);
    raise exception 'FAIL library item with another paper''s ID accepted';
  exception when foreign_key_violation then null; end;
  begin insert into public.source_files (paper_version_id, kind, sha256, byte_size, storage_path, fetched_url)
    values (v, 'pdf', sha, 10, 'sha256/cd/' || sha || '.pdf', 'https://arxiv.org/pdf/2611.00002v1');
    raise exception 'FAIL storage path that does not match the hash accepted';
  exception when check_violation then null; end;
  insert into public.papers (arxiv_id) values ('hep-th/9901001'), ('math.GT/0309136');
  raise notice 'PASS duplicate keys, versioned IDs, mismatched paper IDs and wrong storage paths are rejected; old-style IDs accepted';
end $$;

-- 4. Library and authorization: A adds the version; B is not authorized for it.
do $$
declare
  a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v uuid := (select pv.id from public.paper_versions pv join public.papers p on p.id = pv.paper_id where p.arxiv_id = '2611.00002' and pv.version = 1);
  first record; again record; n int;
begin
  select * into first from public.add_library_item(a, v);
  select * into again from public.add_library_item(a, v);
  if not first.created or again.created or first.added_at <> again.added_at then raise exception 'FAIL add_library_item: % then %', first, again; end if;
  select count(*) into n from public.add_library_item(a, gen_random_uuid());
  if n <> 0 then raise exception 'FAIL add_library_item returned a row for a missing version'; end if;

  select count(*) into n from public.authorize_paper_scope(a, array[v]);
  if n <> 1 then raise exception 'FAIL owner not authorized (% rows)', n; end if;
  select count(*) into n from public.authorize_paper_scope(b, array[v]);
  if n <> 0 then raise exception 'FAIL another user''s version was authorized (% rows)', n; end if;
  select count(*) into n from public.authorize_paper_scope(a, array[v, gen_random_uuid()]);
  if n <> 1 then raise exception 'FAIL a missing version was authorized'; end if;
  raise notice 'PASS A is authorized for its version; B and a missing ID are not';
end $$;

-- 5. list_library pages newest first with a keyset cursor and shows only the caller's items.
do $$
declare
  a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  i int; v uuid; last record; n int; total int := 0; seen uuid[] := '{}';
begin
  for i in 10..14 loop
    select id into v from public.get_or_create_paper_version('2611.000' || i, 1, 'Paper ' || i, '["X"]', '', '{}', null, null, '{}');
    insert into public.library_items (user_id, paper_version_id, paper_id, added_at)
      select a, pv.id, pv.paper_id, now() - make_interval(mins => i) from public.paper_versions pv where pv.id = v;
  end loop;
  -- A now has 6 items. Page through 4 at a time.
  for last in select * from public.list_library(a, 4) loop total := total + 1; seen := seen || last.paper_version_id; end loop;
  select count(*) into n from public.list_library(a, 4, last.added_at, last.paper_version_id);
  total := total + n;
  select count(*) into n from public.list_library(b, 4);
  if total <> 6 or n <> 0 then raise exception 'FAIL list_library: A saw %, B saw %', total, n; end if;
  if exists (select 1 from public.list_library(a, 4, last.added_at, last.paper_version_id) l where l.paper_version_id = any (seen)) then
    raise exception 'FAIL the second page repeated a first-page item';
  end if;
  raise notice 'PASS list_library returns A''s 6 items across two pages without repeats; B sees none';
end $$;

-- 6. Deleting a learning workspace keeps the library item; deleting an account removes only its library.
do $$
declare
  a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  ws text := repeat('c', 64);
  versions_before int := (select count(*) from public.paper_versions);
  v uuid := (select paper_version_id from public.library_items where user_id = a order by added_at desc limit 1);
begin
  insert into public.paper_workspaces (user_id, id, filename, extracted_text, sections, parser_version)
    values (a, ws, 'p.pdf', 'text', '[{"id":"s1"}]', 'arxiv-v1');
  update public.library_items set workspace_id = ws where user_id = a and paper_version_id = v;
  delete from public.paper_workspaces where user_id = a and id = ws;
  if (select workspace_id from public.library_items where user_id = a and paper_version_id = v) is not null then
    raise exception 'FAIL workspace link not cleared';
  end if;
  delete from auth.users where id = a;
  if exists (select 1 from public.library_items where user_id = a) then raise exception 'FAIL library survived account deletion'; end if;
  if (select count(*) from public.paper_versions) <> versions_before then raise exception 'FAIL shared rows were deleted with the account'; end if;
  raise notice 'PASS workspace deletion clears only the link; account deletion removes its library and keeps % shared versions', versions_before;
end $$;

-- 7. The restrictive storage policy hides paper-sources from browser roles even with a broad permissive policy.
insert into storage.buckets (id, name, public) values ('t0042-open', 't0042-open', true);
insert into storage.objects (bucket_id, name) values
  ('paper-sources', 'sha256/ab/' || repeat('ab', 32) || '.pdf'), ('t0042-open', 'visible.txt');
create policy t0042_broad_test_policy on storage.objects for all to anon, authenticated using (true) with check (true);
do $$
declare
  r text; n int; open_n int; updated int;
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    select count(*) filter (where bucket_id = 'paper-sources'), count(*) filter (where bucket_id = 't0042-open') into n, open_n from storage.objects;
    begin
      insert into storage.objects (bucket_id, name) values ('paper-sources', r || '.pdf');
      reset role;
      raise exception 'FAIL % could upload to paper-sources', r;
    exception when insufficient_privilege then null;
    end;
    begin
      update storage.objects set name = name where bucket_id = 'paper-sources';
      get diagnostics updated = row_count;
    end;
    reset role;
    if n <> 0 or updated <> 0 or open_n <> 1 then
      raise exception 'FAIL % saw % and updated % paper-sources objects, and saw % open objects', r, n, updated, open_n;
    end if;
  end loop;
  set local role service_role;
  select count(*) into n from storage.objects where bucket_id = 'paper-sources';
  reset role;
  if n <> 1 then raise exception 'FAIL service_role sees % paper-sources objects', n; end if;
  raise notice 'PASS anon and authenticated see 0 paper-sources objects (the open bucket stays visible) and cannot write; service_role sees 1';
end $$;

-- Control: without the restrictive policy, the broad test policy would expose the object.
drop policy paper_sources_server_access_only on storage.objects;
do $$
declare n int;
begin
  set local role anon;
  select count(*) into n from storage.objects where bucket_id = 'paper-sources';
  reset role;
  if n <> 1 then raise exception 'FAIL control: anon sees % paper-sources objects without the restrictive policy', n; end if;
  raise notice 'PASS control: without the restrictive policy anon would see the object (so the check above is meaningful)';
end $$;

rollback;
